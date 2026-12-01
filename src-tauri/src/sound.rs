//! 合成的键鼠音效、换班对峙时的哈气声和 AI 助手提醒的喵声。全部用公式现算,不带任何音频素材。
//! 声音设备只在专用线程里打开和使用(mac 的音频流不能跨线程),其它线程通过通道发指令。

use std::f32::consts::PI;
use std::num::NonZero;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex};
use std::thread;

use rodio::buffer::SamplesBuffer;
use rodio::{DeviceSinkBuilder, MixerDeviceSink, Source};
use serde::Deserialize;

const RATE: u32 = 44_100;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SoundKind {
    KeyDown,
    SpaceDown,
    KeyUp,
    MouseDown,
    Voice,
    /// AI 助手等你确认 / 干完活时的一声喵
    Meow,
    PreviewKey,
    PreviewMouse,
}

/// 前端「设置」里的音效配置
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SoundConfig {
    pub key_enabled: bool,
    pub key_volume: f32,
    /// 0 = MX Clear 段落轴,1 = MX Blue 青轴,2 = 红轴
    pub key_timbre: usize,
    pub mouse_enabled: bool,
    pub mouse_volume: f32,
    /// 0 = 清脆,1 = 游戏鼠标
    pub mouse_timbre: usize,
    pub voice_enabled: bool,
    /// 隐私模式 / 暂停同步 / 全屏躲起来时整体静音
    pub muted: bool,
}

impl Default for SoundConfig {
    fn default() -> Self {
        Self {
            key_enabled: true,
            key_volume: 0.6,
            key_timbre: 0,
            mouse_enabled: true,
            mouse_volume: 0.5,
            mouse_timbre: 0,
            voice_enabled: true,
            // 前端把设置推过来之前先不出声
            muted: true,
        }
    }
}

pub struct SoundPlayer {
    tx: Mutex<Sender<SoundKind>>,
    config: Arc<Mutex<SoundConfig>>,
}

impl SoundPlayer {
    pub fn start() -> Self {
        let (tx, rx) = channel::<SoundKind>();
        let config = Arc::new(Mutex::new(SoundConfig::default()));
        let shared = config.clone();
        thread::spawn(move || {
            let bank = Bank::new();
            let broken = Arc::new(AtomicBool::new(false));
            let mut sink: Option<MixerDeviceSink> = None;
            let mut seed: u32 = 0x9e37_79b9;
            while let Ok(kind) = rx.recv() {
                let cfg = match shared.lock() {
                    Ok(c) => c.clone(),
                    Err(_) => continue,
                };
                let Some((buffer, volume)) = bank.pick(kind, &cfg, &mut seed) else { continue };
                // 插拔耳机等导致输出设备失效时,下一次播放重新打开
                if broken.swap(false, Ordering::SeqCst) {
                    sink = None;
                }
                if sink.is_none() {
                    sink = open_sink(broken.clone());
                }
                if let Some(s) = sink.as_ref() {
                    s.mixer().add(buffer.amplify(volume));
                }
            }
        });
        Self { tx: Mutex::new(tx), config }
    }

    pub fn play(&self, kind: SoundKind) {
        if let Ok(tx) = self.tx.lock() {
            let _ = tx.send(kind);
        }
    }
}

fn open_sink(broken: Arc<AtomicBool>) -> Option<MixerDeviceSink> {
    let builder = DeviceSinkBuilder::from_default_device().ok()?;
    let mut sink = builder
        .with_error_callback(move |_| broken.store(true, Ordering::SeqCst))
        .open_stream()
        .ok()?;
    sink.log_on_drop(false);
    Some(sink)
}

#[tauri::command]
pub fn set_sound_config(state: tauri::State<'_, SoundPlayer>, config: SoundConfig) {
    if let Ok(mut c) = state.config.lock() {
        *c = config;
    }
}

#[tauri::command]
pub fn play_sound(state: tauri::State<'_, SoundPlayer>, kind: String) {
    let kind = match kind.as_str() {
        "voice" => SoundKind::Voice,
        "meow" => SoundKind::Meow,
        "preview-key" => SoundKind::PreviewKey,
        "preview-mouse" => SoundKind::PreviewMouse,
        "key" => SoundKind::KeyDown,
        _ => return,
    };
    state.play(kind);
}

/// 预先合成好的全部音效
struct Bank {
    key_down: Vec<Vec<SamplesBuffer>>,
    space_down: Vec<SamplesBuffer>,
    key_up: Vec<Vec<SamplesBuffer>>,
    mouse: Vec<SamplesBuffer>,
    hiss: SamplesBuffer,
    meow: SamplesBuffer,
}

impl Bank {
    fn new() -> Self {
        let timbres = [Timbre::Clear, Timbre::Blue, Timbre::Red];
        Self {
            key_down: timbres
                .iter()
                .map(|t| (0..4).map(|i| key_down(*t, i + 1, 1.0 + i as f32 * 0.08, 0.07)).collect())
                .collect(),
            space_down: timbres.iter().map(|t| key_down(*t, 9, 0.7, 0.09)).collect(),
            key_up: timbres
                .iter()
                .map(|t| (0..3).map(|i| key_up(*t, i + 20, 1.0 + i as f32 * 0.07)).collect())
                .collect(),
            mouse: vec![mouse_crisp(), mouse_heavy()],
            hiss: hiss(),
            meow: meow(),
        }
    }

    fn pick(&self, kind: SoundKind, cfg: &SoundConfig, seed: &mut u32) -> Option<(SamplesBuffer, f32)> {
        let t = cfg.key_timbre.min(2);
        let mut any = |list: &[SamplesBuffer]| -> SamplesBuffer {
            *seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            list[(*seed >> 16) as usize % list.len()].clone()
        };
        match kind {
            SoundKind::PreviewKey => Some((self.key_down[t][0].clone(), cfg.key_volume)),
            SoundKind::PreviewMouse => Some((self.mouse[cfg.mouse_timbre.min(1)].clone(), cfg.mouse_volume)),
            _ if cfg.muted => None,
            SoundKind::KeyDown if cfg.key_enabled => Some((any(&self.key_down[t]), cfg.key_volume)),
            SoundKind::SpaceDown if cfg.key_enabled => Some((self.space_down[t].clone(), cfg.key_volume)),
            SoundKind::KeyUp if cfg.key_enabled => Some((any(&self.key_up[t]), cfg.key_volume)),
            SoundKind::MouseDown if cfg.mouse_enabled => Some((self.mouse[cfg.mouse_timbre.min(1)].clone(), cfg.mouse_volume)),
            SoundKind::Voice if cfg.voice_enabled => Some((self.hiss.clone(), 0.8)),
            SoundKind::Meow => Some((self.meow.clone(), 0.55)),
            _ => None,
        }
    }
}

#[derive(Clone, Copy)]
enum Timbre {
    Clear,
    Blue,
    Red,
}

/// 按公式逐个采样生成;噪声用固定种子,同一个变体每次听起来一样。结尾 64 个采样淡出,防爆音
fn render(length: f32, seed: u32, mut sample: impl FnMut(f32, &mut dyn FnMut() -> f32) -> f32) -> SamplesBuffer {
    let frames = (RATE as f32 * length) as usize;
    let mut state = seed;
    let mut noise = move || {
        state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        (state >> 8) as f32 / (1u32 << 24) as f32 * 2.0 - 1.0
    };
    let data: Vec<f32> = (0..frames)
        .map(|i| {
            let t = i as f32 / RATE as f32;
            let tail = ((frames - i) as f32 / 64.0).min(1.0);
            (sample(t, &mut noise) * tail).clamp(-1.0, 1.0)
        })
        .collect();
    SamplesBuffer::new(NonZero::new(1).unwrap(), NonZero::new(RATE).unwrap(), data)
}

fn sine(freq: f32, t: f32) -> f32 {
    (2.0 * PI * freq * t).sin()
}

fn key_down(timbre: Timbre, seed: u32, pitch: f32, length: f32) -> SamplesBuffer {
    match timbre {
        // 段落:噪声瞬态 + 低频触底 + 高频段落点 + 触底二次撞击
        Timbre::Clear => render(length, seed, |t, noise| {
            let transient = noise() * (-t / 0.0032).exp() * 0.5;
            let body = sine(175.0 * pitch, t) * (-t / 0.011).exp() * 0.55;
            let bump = sine(2150.0 * pitch, t) * (-t / 0.0022).exp() * 0.28;
            let bottom = if t >= 0.009 { noise() * (-(t - 0.009) / 0.0028).exp() * 0.32 } else { 0.0 };
            (transient + body + bump + bottom) * 0.8
        }),
        // 青轴:两声脆响(咔-哒),高频为主
        Timbre::Blue => render(length, seed, |t, noise| {
            let mut click = |t0: f32, gain: f32| {
                if t < t0 {
                    return 0.0;
                }
                let d = t - t0;
                (noise() * (-d / 0.0009).exp() * 0.6 + sine(4700.0 * pitch, d) * (-d / 0.0013).exp() * 0.5) * gain
            };
            let first = click(0.0, 1.0);
            let second = click(0.011, 0.55);
            let body = sine(210.0 * pitch, t) * (-t / 0.008).exp() * 0.3;
            (first + second + body) * 0.75
        }),
        // 线性:没有段落点,闷闷的一下
        Timbre::Red => render(length, seed, |t, noise| {
            let transient = noise() * (-t / 0.0024).exp() * 0.22;
            let body = sine(140.0 * pitch, t) * (-t / 0.015).exp() * 0.6;
            let upper = sine(300.0 * pitch, t) * (-t / 0.006).exp() * 0.2;
            (transient + body + upper) * 0.75
        }),
    }
}

fn key_up(timbre: Timbre, seed: u32, pitch: f32) -> SamplesBuffer {
    match timbre {
        Timbre::Clear => render(0.035, seed, |t, noise| {
            noise() * (-t / 0.0022).exp() * 0.22 + sine(2700.0 * pitch, t) * (-t / 0.0018).exp() * 0.14
        }),
        Timbre::Blue => render(0.03, seed, |t, noise| {
            noise() * (-t / 0.0008).exp() * 0.35 + sine(5200.0 * pitch, t) * (-t / 0.0011).exp() * 0.3
        }),
        Timbre::Red => render(0.03, seed, |t, noise| {
            sine(220.0 * pitch, t) * (-t / 0.006).exp() * 0.16 + noise() * (-t / 0.0015).exp() * 0.08
        }),
    }
}

fn mouse_crisp() -> SamplesBuffer {
    render(0.025, 77, |t, noise| {
        sine(3300.0, t) * (-t / 0.0014).exp() * 0.35 + noise() * (-t / 0.0009).exp() * 0.25
    })
}

fn mouse_heavy() -> SamplesBuffer {
    render(0.04, 78, |t, noise| {
        sine(1900.0, t) * (-t / 0.0022).exp() * 0.4 + sine(420.0, t) * (-t / 0.006).exp() * 0.35 + noise() * (-t / 0.0012).exp() * 0.25
    })
}

/// 猫哈气:高通噪声 + 低吼颤音,两段「哈——」
fn hiss() -> SamplesBuffer {
    let mut previous = 0.0;
    render(2.6, 99, move |t, noise| {
        let envelope = |t0: f32, hold: f32| {
            if t < t0 {
                return 0.0;
            }
            let d = t - t0;
            (d / 0.04).min(1.0) * if d < hold { 1.0 } else { (-(d - hold) / 0.18).exp() }
        };
        let env = envelope(0.0, 0.7).max(envelope(1.3, 0.8) * 0.9);
        let n = noise();
        let high = n - previous;
        previous = n;
        let growl = (2.0 * PI * 92.0 * t + 2.5 * sine(7.0, t)).sin() * (0.55 + 0.45 * sine(23.0, t));
        (high * 0.42 + growl * 0.22) * env
    })
}

/// 一声「喵——」:音高先升后落,带两个泛音和一点颤音,开头柔和、结尾慢慢收
fn meow() -> SamplesBuffer {
    let length = 0.62;
    let mut phase = 0.0f32;
    render(length, 7, move |t, _noise| {
        let u = t / length;
        let pitch = 520.0 + 360.0 * (PI * u.min(1.0)).sin().powf(0.8) - 120.0 * u + 6.0 * sine(6.5, t);
        phase += 2.0 * PI * pitch / RATE as f32;
        let attack = (t / 0.05).min(1.0);
        let release = ((length - t) / 0.18).clamp(0.0, 1.0);
        // 嘴从闭到张再闭:高次泛音跟着先多后少,听起来像「咪-嗷」
        let open = (PI * u).sin();
        let voice = phase.sin() + 0.45 * open * (2.0 * phase).sin() + 0.2 * open * (3.0 * phase).sin();
        voice * attack * release * 0.42
    })
}
