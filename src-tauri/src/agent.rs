//! AI 编程助手(Claude Code / Codex)的状态提醒。
//!
//! 本机开一个只听 127.0.0.1 的小口子,助手的 hook 用 curl 把事件 POST 过来,这里只挑出
//! 「在干活 / 等你确认 / 干完了 / 会话结束」这几种状态转给猫,对话内容一概不读、不转发。
//! 另外负责把这条 curl 加进(或移出)Claude Code 的 settings.json。

use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Map, Value};
use tauri::{AppHandle, Emitter};

/// 固定端口:hook 命令里写死这个地址,换端口就得重新接入
pub const PORT: u16 = 47823;
/// 请求必须带这个头。浏览器里的网页带自定义头会先发预检,这里不回 CORS 头,网页就发不进来
const MARKER: &str = "X-PawType";
const MAX_BODY: usize = 64 * 1024;
const MAX_HEAD: usize = 8 * 1024;
/// 接入时写进 Claude Code 的事件
const CLAUDE_EVENTS: [&str; 7] = [
    "UserPromptSubmit",
    "PreToolUse",
    "PostToolUse",
    "PermissionRequest",
    "Notification",
    "Stop",
    "SessionEnd",
];

/// 小口子有没有开起来(端口被占用时开不起来,设置页要提示)
pub struct AgentServer {
    listening: AtomicBool,
}

/// 发给前端的事件
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct AgentEvent {
    /// claude / codex
    pub source: String,
    /// working / waiting / done / ended
    pub state: String,
    pub session: String,
    /// 等确认时是哪个工具(Bash、Edit…),其它情况为空
    pub detail: String,
}

pub fn start(app: AppHandle) -> AgentServer {
    let server = AgentServer { listening: AtomicBool::new(false) };
    // 端口被占用(多半是另一个程序)时开不起来:提醒用不了,但不影响猫的其它功能,设置页会提示
    if let Ok(listener) = TcpListener::bind(("127.0.0.1", PORT)) {
        server.listening.store(true, Ordering::SeqCst);
        serve(listener, move |event| {
            let _ = app.emit_to("main", "agent", event);
        });
    }
    server
}

/// 每个连接一个短命线程;收到有用的事件就交给 emit
fn serve(listener: TcpListener, emit: impl Fn(AgentEvent) + Clone + Send + 'static) {
    thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let emit = emit.clone();
            thread::spawn(move || handle(stream, emit));
        }
    });
}

fn handle(mut stream: TcpStream, emit: impl Fn(AgentEvent)) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
    let status = match read_request(&mut stream) {
        Ok(req) => match route(&req) {
            Ok(Some(event)) => {
                emit(event);
                204
            }
            Ok(None) => 204,
            Err(code) => code,
        },
        Err(code) => code,
    };
    let reason = match status {
        204 => "No Content",
        400 => "Bad Request",
        404 => "Not Found",
        405 => "Method Not Allowed",
        413 => "Payload Too Large",
        _ => "Error",
    };
    let _ = write!(stream, "HTTP/1.1 {status} {reason}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
}

#[derive(Debug)]
struct Request {
    method: String,
    path: String,
    /// 头名一律转小写
    headers: Vec<(String, String)>,
    body: Vec<u8>,
}

impl Request {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str())
    }
}

fn read_request(stream: &mut impl Read) -> Result<Request, u16> {
    let mut buf = Vec::with_capacity(1024);
    let mut chunk = [0u8; 4096];
    let head_end = loop {
        if let Some(i) = find(&buf, b"\r\n\r\n") {
            break i;
        }
        if buf.len() > MAX_HEAD {
            return Err(413);
        }
        let n = stream.read(&mut chunk).map_err(|_| 400u16)?;
        if n == 0 {
            return Err(400);
        }
        buf.extend_from_slice(&chunk[..n]);
    };
    let head = std::str::from_utf8(&buf[..head_end]).map_err(|_| 400u16)?;
    let mut lines = head.split("\r\n");
    let mut first = lines.next().unwrap_or_default().split(' ');
    let method = first.next().unwrap_or_default().to_string();
    let path = first.next().unwrap_or_default().to_string();
    let headers: Vec<(String, String)> = lines
        .filter_map(|l| l.split_once(':'))
        .map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim().to_string()))
        .collect();
    let length = headers
        .iter()
        .find(|(k, _)| k == "content-length")
        .map(|(_, v)| v.parse::<usize>().map_err(|_| 400u16))
        .transpose()?
        .unwrap_or(0);
    if length > MAX_BODY {
        return Err(413);
    }
    let mut body = buf[head_end + 4..].to_vec();
    while body.len() < length {
        let n = stream.read(&mut chunk).map_err(|_| 400u16)?;
        if n == 0 {
            return Err(400);
        }
        body.extend_from_slice(&chunk[..n]);
    }
    body.truncate(length);
    Ok(Request { method, path, headers, body })
}

fn find(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

/// 校验请求并挑出状态;Ok(None) 表示收下了但这个事件猫不关心
fn route(req: &Request) -> Result<Option<AgentEvent>, u16> {
    if req.path != "/hook" {
        return Err(404);
    }
    if req.method != "POST" {
        return Err(405);
    }
    let source = match req.header(&MARKER.to_ascii_lowercase()) {
        Some("claude") => "claude",
        Some("codex") => "codex",
        _ => return Err(400),
    };
    let payload: Value = serde_json::from_slice(&req.body).map_err(|_| 400u16)?;
    Ok(if source == "claude" { from_claude(&payload) } else { from_codex(&payload) })
}

fn text(v: &Value, key: &str) -> String {
    v.get(key).and_then(Value::as_str).unwrap_or_default().chars().take(64).collect()
}

fn event(source: &str, state: &str, session: String, detail: String) -> Option<AgentEvent> {
    Some(AgentEvent { source: source.into(), state: state.into(), session, detail })
}

/// Claude Code 的 hook 输入:只读事件名、会话 id、工具名;提示词、回复、通知原文都不读
fn from_claude(v: &Value) -> Option<AgentEvent> {
    let session = text(v, "session_id");
    match v.get("hook_event_name").and_then(Value::as_str)? {
        "UserPromptSubmit" | "PreToolUse" | "PostToolUse" => event("claude", "working", session, String::new()),
        "PermissionRequest" => event("claude", "waiting", session, text(v, "tool_name")),
        // 通知里只有「要权限」这一种算等你;「空闲等输入」在 Stop 时已经提醒过了
        "Notification" if text(v, "message").to_ascii_lowercase().contains("permission") => {
            event("claude", "waiting", session, String::new())
        }
        "Stop" => event("claude", "done", session, String::new()),
        "SessionEnd" => event("claude", "ended", session, String::new()),
        _ => None,
    }
}

/// Codex 的 notify 目前只有「这一轮做完了」一种
fn from_codex(v: &Value) -> Option<AgentEvent> {
    match v.get("type").and_then(Value::as_str)? {
        "agent-turn-complete" => event("codex", "done", text(v, "thread-id"), String::new()),
        _ => None,
    }
}

// ---------- 接入 Claude Code ----------

/// Claude Code 的用户配置文件。CLAUDE_CONFIG_DIR 优先,其次是用户目录下的 .claude
fn claude_settings_path() -> Option<PathBuf> {
    if let Some(dir) = std::env::var_os("CLAUDE_CONFIG_DIR").filter(|d| !d.is_empty()) {
        return Some(PathBuf::from(dir).join("settings.json"));
    }
    let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE"))?;
    Some(PathBuf::from(home).join(".claude").join("settings.json"))
}

/// hook 里跑的命令:把事件原样 POST 给猫。输出丢掉(有的事件会把 hook 的输出当成上下文),
/// 最多等 2 秒,失败也返回成功,猫没开时不拖慢、不打断助手
fn hook_command(source: &str) -> String {
    format!(
        "curl -s --noproxy '*' -o /dev/null -m 2 -H '{MARKER}: {source}' -H 'Content-Type: application/json' --data-binary @- http://127.0.0.1:{PORT}/hook || true"
    )
}

fn is_ours(hook: &Value) -> bool {
    hook.get("command").and_then(Value::as_str).is_some_and(|c| c.contains(MARKER))
}

/// 去掉所有带标记的 hook;某个事件被清空后连事件一起删,hooks 整个空了也删
fn strip_ours(settings: &mut Value) {
    let Some(hooks) = settings.get_mut("hooks").and_then(Value::as_object_mut) else { return };
    for groups in hooks.values_mut() {
        let Some(list) = groups.as_array_mut() else { continue };
        for group in list.iter_mut() {
            if let Some(inner) = group.get_mut("hooks").and_then(Value::as_array_mut) {
                inner.retain(|h| !is_ours(h));
            }
        }
        list.retain(|g| g.get("hooks").and_then(Value::as_array).is_none_or(|h| !h.is_empty()));
    }
    hooks.retain(|_, g| g.as_array().is_none_or(|l| !l.is_empty()));
    if hooks.is_empty() {
        if let Some(obj) = settings.as_object_mut() {
            obj.remove("hooks");
        }
    }
}

fn has_ours(settings: &Value) -> bool {
    settings
        .get("hooks")
        .and_then(Value::as_object)
        .is_some_and(|hooks| {
            hooks.values().filter_map(Value::as_array).flatten().any(|g| {
                g.get("hooks").and_then(Value::as_array).is_some_and(|l| l.iter().any(is_ours))
            })
        })
}

fn add_ours(settings: &mut Value) -> Result<(), String> {
    strip_ours(settings);
    let root = settings.as_object_mut().ok_or("settings.json 的最外层不是对象")?;
    let hooks = root.entry("hooks").or_insert_with(|| Value::Object(Map::new()));
    let hooks = hooks.as_object_mut().ok_or("settings.json 里的 hooks 不是对象")?;
    for name in CLAUDE_EVENTS {
        let list = hooks.entry(name).or_insert_with(|| Value::Array(Vec::new()));
        let list = list.as_array_mut().ok_or_else(|| format!("hooks.{name} 不是数组"))?;
        list.push(json!({
            "matcher": "",
            "hooks": [{ "type": "command", "command": hook_command("claude"), "timeout": 5 }]
        }));
    }
    Ok(())
}

fn read_settings(path: &Path) -> Result<Value, String> {
    match fs::read_to_string(path) {
        Ok(raw) if raw.trim().is_empty() => Ok(json!({})),
        Ok(raw) => serde_json::from_str(&raw).map_err(|e| format!("settings.json 解析失败,没有改动:{e}")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(json!({})),
        Err(e) => Err(format!("读取 settings.json 失败:{e}")),
    }
}

/// 先写临时文件再改名,写一半断电也不会把原文件写坏
fn write_settings(path: &Path, settings: &Value) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| format!("创建配置目录失败:{e}"))?;
    }
    let mut text = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    text.push('\n');
    let tmp = path.with_extension("json.pawtype-tmp");
    fs::write(&tmp, text).map_err(|e| format!("写入失败:{e}"))?;
    fs::rename(&tmp, path).map_err(|e| format!("写入失败:{e}"))
}

fn install_at(path: &Path) -> Result<(), String> {
    let mut settings = read_settings(path)?;
    if path.exists() {
        // 每次接入前留一份原样备份,出问题可以手动还原
        fs::copy(path, path.with_extension("json.pawtype-backup")).map_err(|e| format!("备份失败,没有改动:{e}"))?;
    }
    add_ours(&mut settings)?;
    write_settings(path, &settings)
}

fn uninstall_at(path: &Path) -> Result<(), String> {
    if !path.exists() {
        return Ok(());
    }
    let mut settings = read_settings(path)?;
    if !has_ours(&settings) {
        return Ok(());
    }
    strip_ours(&mut settings);
    write_settings(path, &settings)
}

/// 填进 ~/.codex/config.toml 的一行。Codex 会把事件 JSON 追加成最后一个参数,正好接在 --data-binary 后面
fn codex_notify_line() -> String {
    format!(
        "notify = [\"curl\", \"-s\", \"--noproxy\", \"*\", \"-o\", \"/dev/null\", \"-m\", \"2\", \"-H\", \"{MARKER}: codex\", \"-H\", \"Content-Type: application/json\", \"http://127.0.0.1:{PORT}/hook\", \"--data-binary\"]"
    )
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HookStatus {
    /// 收事件的小口子开起来了没有
    listening: bool,
    port: u16,
    claude_installed: bool,
    claude_settings: String,
    /// 填进 ~/.codex/config.toml 的一行
    codex_notify: String,
}

#[tauri::command]
pub fn agent_hook_status(state: tauri::State<'_, AgentServer>) -> HookStatus {
    let path = claude_settings_path();
    HookStatus {
        listening: state.listening.load(Ordering::SeqCst),
        port: PORT,
        claude_installed: path.as_deref().and_then(|p| read_settings(p).ok()).is_some_and(|s| has_ours(&s)),
        claude_settings: path.map(|p| p.display().to_string()).unwrap_or_default(),
        codex_notify: codex_notify_line(),
    }
}

#[tauri::command]
pub fn agent_hook_install() -> Result<(), String> {
    install_at(&claude_settings_path().ok_or("找不到用户目录")?)
}

#[tauri::command]
pub fn agent_hook_uninstall() -> Result<(), String> {
    uninstall_at(&claude_settings_path().ok_or("找不到用户目录")?)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn raw(head: &str, body: &str) -> Vec<u8> {
        format!("{head}\r\nContent-Length: {}\r\n\r\n{body}", body.len()).into_bytes()
    }

    fn parse(bytes: Vec<u8>) -> Result<Option<AgentEvent>, u16> {
        let req = read_request(&mut bytes.as_slice())?;
        route(&req)
    }

    fn post(source: &str, body: &str) -> Result<Option<AgentEvent>, u16> {
        parse(raw(&format!("POST /hook HTTP/1.1\r\nHost: x\r\nX-PawType: {source}"), body))
    }

    #[test]
    fn maps_claude_events() {
        let st = |name: &str, extra: &str| {
            post("claude", &format!(r#"{{"hook_event_name":"{name}","session_id":"s1"{extra}}}"#)).unwrap().map(|e| e.state)
        };
        assert_eq!(st("UserPromptSubmit", r#","prompt":"秘密""#).as_deref(), Some("working"));
        assert_eq!(st("PostToolUse", "").as_deref(), Some("working"));
        assert_eq!(st("Stop", "").as_deref(), Some("done"));
        assert_eq!(st("SessionEnd", "").as_deref(), Some("ended"));
        assert_eq!(st("Notification", r#","message":"Claude needs your permission to use Bash""#).as_deref(), Some("waiting"));
        assert_eq!(st("Notification", r#","message":"Claude is waiting for your input""#), None);
        assert_eq!(st("PreCompact", ""), None);
        let waiting = post("claude", r#"{"hook_event_name":"PermissionRequest","session_id":"s1","tool_name":"Bash"}"#).unwrap().unwrap();
        assert_eq!((waiting.state.as_str(), waiting.detail.as_str(), waiting.session.as_str()), ("waiting", "Bash", "s1"));
    }

    #[test]
    fn maps_codex_events() {
        let done = post("codex", r#"{"type":"agent-turn-complete","thread-id":"t9","last-assistant-message":"x"}"#).unwrap().unwrap();
        assert_eq!((done.source.as_str(), done.state.as_str(), done.session.as_str()), ("codex", "done", "t9"));
        assert_eq!(post("codex", r#"{"type":"other"}"#).unwrap(), None);
    }

    #[test]
    fn rejects_bad_requests() {
        assert_eq!(post("browser", "{}"), Err(400));
        assert_eq!(parse(raw("POST /hook HTTP/1.1\r\nHost: x", "{}")), Err(400));
        assert_eq!(parse(raw("GET /hook HTTP/1.1\r\nX-PawType: claude", "")), Err(405));
        assert_eq!(parse(raw("OPTIONS /hook HTTP/1.1\r\nX-PawType: claude", "")), Err(405));
        assert_eq!(parse(raw("POST /other HTTP/1.1\r\nX-PawType: claude", "{}")), Err(404));
        assert_eq!(post("claude", "not json"), Err(400));
        let big = format!("POST /hook HTTP/1.1\r\nX-PawType: claude\r\nContent-Length: {}\r\n\r\n", MAX_BODY + 1);
        assert_eq!(parse(big.into_bytes()), Err(413));
        // 头里声明的长度比实际短:按声明的截断
        let short = "POST /hook HTTP/1.1\r\nX-PawType: claude\r\nContent-Length: 2\r\n\r\n{}garbage";
        assert_eq!(parse(short.as_bytes().to_vec()), Ok(None));
    }

    fn temp_settings(name: &str, content: Option<&str>) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("pawtype-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("settings.json");
        if let Some(c) = content {
            fs::write(&path, c).unwrap();
        }
        path
    }

    const EXISTING: &str = r#"{
  "model": "opus",
  "hooks": {
    "Stop": [{ "matcher": "", "hooks": [{ "type": "command", "command": "other-stop.sh" }] }]
  },
  "permissions": { "allow": [] }
}"#;

    #[test]
    fn install_keeps_existing_hooks_and_is_idempotent() {
        let path = temp_settings("install", Some(EXISTING));
        install_at(&path).unwrap();
        install_at(&path).unwrap();
        let v: Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        assert!(has_ours(&v));
        assert_eq!(v["model"], "opus");
        let stop = v["hooks"]["Stop"].as_array().unwrap();
        // 原来那条还在,我们的只有一条(重复接入不叠加)
        assert_eq!(stop.len(), 2);
        assert_eq!(stop[0]["hooks"][0]["command"], "other-stop.sh");
        for name in CLAUDE_EVENTS {
            let ours = v["hooks"][name].as_array().unwrap().iter().filter(|g| g["hooks"].as_array().unwrap().iter().any(is_ours)).count();
            assert_eq!(ours, 1, "{name}");
        }
        assert!(fs::read_to_string(path.with_extension("json.pawtype-backup")).unwrap().contains("other-stop.sh"));
        // 原有键的顺序不变
        let keys: Vec<&String> = v.as_object().unwrap().keys().collect();
        assert_eq!(keys, ["model", "hooks", "permissions"]);
    }

    #[test]
    fn uninstall_restores_original_hooks() {
        let path = temp_settings("uninstall", Some(EXISTING));
        install_at(&path).unwrap();
        uninstall_at(&path).unwrap();
        let v: Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        let original: Value = serde_json::from_str(EXISTING).unwrap();
        assert_eq!(v, original);
    }

    #[test]
    fn install_creates_missing_file_and_uninstall_drops_empty_hooks() {
        let path = temp_settings("fresh", None);
        install_at(&path).unwrap();
        assert!(has_ours(&read_settings(&path).unwrap()));
        uninstall_at(&path).unwrap();
        assert_eq!(read_settings(&path).unwrap(), json!({}));
    }

    #[test]
    fn refuses_to_touch_broken_settings() {
        let path = temp_settings("broken", Some("{ not json"));
        assert!(install_at(&path).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "{ not json");
    }

    /// 端到端:真起一个监听,用接入时写进 settings.json 的那条命令(真的 curl)把事件发过来
    #[test]
    fn real_curl_command_reaches_the_server() {
        use std::process::{Command, Stdio};
        use std::sync::mpsc::channel;
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let (tx, rx) = channel();
        serve(listener, move |e| {
            let _ = tx.send(e);
        });
        let cmd = hook_command("claude").replace(&PORT.to_string(), &port.to_string());
        let mut child = Command::new("sh").arg("-c").arg(&cmd).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
        child.stdin.take().unwrap().write_all(br#"{"hook_event_name":"PermissionRequest","session_id":"e2e","tool_name":"Bash","tool_input":{"command":"rm -rf x"}}"#).unwrap();
        let out = child.wait_with_output().unwrap();
        assert!(out.status.success());
        // hook 的输出必须是空的,否则会被助手当成上下文或决定
        assert!(out.stdout.is_empty());
        let e = rx.recv_timeout(Duration::from_secs(3)).unwrap();
        assert_eq!((e.state.as_str(), e.detail.as_str(), e.session.as_str()), ("waiting", "Bash", "e2e"));
        // 猫没开(端口没人听)时命令也立刻成功返回
        let dead = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let dead_port = dead.local_addr().unwrap().port();
        drop(dead);
        let cmd = hook_command("claude").replace(&PORT.to_string(), &dead_port.to_string());
        let start = std::time::Instant::now();
        let status = Command::new("sh").arg("-c").arg(&cmd).stdin(Stdio::null()).status().unwrap();
        assert!(status.success() && start.elapsed() < Duration::from_secs(3));
    }

    /// Codex 的 notify 会把 JSON 追加成最后一个参数
    #[test]
    fn codex_notify_line_reaches_the_server() {
        use std::process::Command;
        use std::sync::mpsc::channel;
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let (tx, rx) = channel();
        serve(listener, move |e| {
            let _ = tx.send(e);
        });
        let line = codex_notify_line().replace(&PORT.to_string(), &port.to_string());
        let args: Vec<String> = serde_json::from_str(line.trim_start_matches("notify = ")).unwrap();
        let status = Command::new(&args[0]).args(&args[1..]).arg(r#"{"type":"agent-turn-complete","thread-id":"t1"}"#).status().unwrap();
        assert!(status.success());
        let e = rx.recv_timeout(Duration::from_secs(3)).unwrap();
        assert_eq!((e.source.as_str(), e.state.as_str()), ("codex", "done"));
    }

    #[test]
    fn hook_command_is_quiet_and_never_fails() {
        let cmd = hook_command("claude");
        assert!(cmd.contains("-o /dev/null") && cmd.ends_with("|| true") && cmd.contains("127.0.0.1"));
    }
}
