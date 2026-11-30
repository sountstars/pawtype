//! 全局键鼠监听:后台线程轮询键盘、鼠标状态,比较前后两次的差异得到按下 / 抬起,
//! 发给猫的窗口做动画,同时直接在 Rust 里放按键音(少一次跨进程往返,声音更跟手)。
//!
//! 只读「哪个键被按下」,不读输入法文字、不读剪贴板、不记录任何历史。

use std::collections::HashSet;
use std::thread;
use std::time::{Duration, Instant};

use device_query::{DeviceQuery, DeviceState, Keycode};
use gilrs::{Button, EventType, Gilrs};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::sound::{SoundKind, SoundPlayer};

/// 轮询间隔:6ms,快速轻点也不会漏
const POLL: Duration = Duration::from_millis(6);
/// 鼠标移动事件最多 60 次 / 秒
const MOVE_INTERVAL: Duration = Duration::from_millis(16);

#[derive(Clone, Serialize)]
struct KeyEvent {
    key: String,
    down: bool,
}

#[derive(Clone, Serialize)]
struct MouseMove {
    x: i32,
    y: i32,
}

#[derive(Clone, Serialize)]
struct MouseDown {
    button: usize,
}

#[derive(Clone, Serialize)]
struct PadPress {
    button: &'static str,
}

/// 手柄键名(按 Xbox 布局叫)
fn pad_label(button: Button) -> &'static str {
    match button {
        Button::South => "A",
        Button::East => "B",
        Button::West => "X",
        Button::North => "Y",
        Button::LeftTrigger => "LB",
        Button::RightTrigger => "RB",
        Button::LeftTrigger2 => "LT",
        Button::RightTrigger2 => "RT",
        Button::Select => "⧉",
        Button::Start => "≡",
        Button::Mode => "⌂",
        Button::LeftThumb => "L3",
        Button::RightThumb => "R3",
        Button::DPadUp => "↑",
        Button::DPadDown => "↓",
        Button::DPadLeft => "←",
        Button::DPadRight => "→",
        _ => "🎮",
    }
}

pub fn start(app: AppHandle) {
    thread::spawn(move || {
        let device = wait_for_device();
        let _ = app.emit_to("main", "input-ready", ());
        let mut keys: HashSet<Keycode> = HashSet::new();
        let mut buttons: Vec<bool> = Vec::new();
        let mut last_pos = (i32::MIN, i32::MIN);
        let mut last_move = Instant::now();
        // 没有手柄驱动 / 初始化失败时就不管手柄,键鼠照常
        let mut pads = Gilrs::new().ok();

        loop {
            if let Some(gilrs) = pads.as_mut() {
                while let Some(event) = gilrs.next_event() {
                    if let EventType::ButtonPressed(button, _) = event.event {
                        let _ = app.emit_to("main", "pad", PadPress { button: pad_label(button) });
                    }
                }
            }

            let now_keys: HashSet<Keycode> = device.get_keys().into_iter().collect();
            for key in now_keys.difference(&keys) {
                if let Some(player) = app.try_state::<SoundPlayer>() {
                    player.play(if *key == Keycode::Space { SoundKind::SpaceDown } else { SoundKind::KeyDown });
                }
                let _ = app.emit_to("main", "key", KeyEvent { key: format!("{key:?}"), down: true });
            }
            for key in keys.difference(&now_keys) {
                if let Some(player) = app.try_state::<SoundPlayer>() {
                    player.play(SoundKind::KeyUp);
                }
                let _ = app.emit_to("main", "key", KeyEvent { key: format!("{key:?}"), down: false });
            }
            keys = now_keys;

            let mouse = device.get_mouse();
            for (i, pressed) in mouse.button_pressed.iter().enumerate() {
                let was = buttons.get(i).copied().unwrap_or(false);
                if *pressed && !was {
                    if let Some(player) = app.try_state::<SoundPlayer>() {
                        player.play(SoundKind::MouseDown);
                    }
                    let _ = app.emit_to("main", "mouse-down", MouseDown { button: i });
                }
            }
            buttons = mouse.button_pressed;

            if mouse.coords != last_pos && last_move.elapsed() >= MOVE_INTERVAL {
                last_pos = mouse.coords;
                last_move = Instant::now();
                let _ = app.emit_to("main", "mouse-move", MouseMove { x: mouse.coords.0, y: mouse.coords.1 });
            }

            thread::sleep(POLL);
        }
    });
}

/// mac 要先拿到「辅助功能」授权才能读键盘;没授权就每秒看一次,授权后自动接上,不用重启。
/// 这里不弹系统授权框 —— 什么时候提示由前端决定,免得反复弹
#[cfg(target_os = "macos")]
fn wait_for_device() -> DeviceState {
    loop {
        if macos_accessibility_client::accessibility::application_is_trusted() {
            return DeviceState::new();
        }
        thread::sleep(Duration::from_secs(1));
    }
}

#[cfg(not(target_os = "macos"))]
fn wait_for_device() -> DeviceState {
    DeviceState::new()
}
