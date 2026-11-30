//! 和操作系统打交道的小命令:输入权限、全屏检测、平台名。

/// 键鼠监听是否已授权。mac 需要「辅助功能」授权,prompt 为 true 时弹系统授权框;Windows 不需要
#[tauri::command]
pub fn input_permission(prompt: bool) -> bool {
    #[cfg(target_os = "macos")]
    {
        use macos_accessibility_client::accessibility::{application_is_trusted, application_is_trusted_with_prompt};
        if prompt {
            application_is_trusted_with_prompt()
        } else {
            application_is_trusted()
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = prompt;
        true
    }
}

/// 打开系统设置里的授权页
#[tauri::command]
pub fn open_input_settings() {
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("open")
            .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")
            .spawn();
    }
}

#[tauri::command]
pub fn platform_name() -> &'static str {
    if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(windows) {
        "windows"
    } else {
        "linux"
    }
}

/// 前台是不是浏览器 / 播放器 / 演示 / 会议软件,而且正全屏。只看窗口大小和所属程序名,不读窗口内容
#[tauri::command]
pub fn fullscreen_media_active() -> bool {
    imp::fullscreen_media_active()
}

#[cfg(target_os = "macos")]
mod imp {
    use core_foundation::base::{CFType, TCFType};
    use core_foundation::dictionary::CFDictionary;
    use core_foundation::number::CFNumber;
    use core_foundation::string::CFString;
    use core_graphics::display::CGDisplay;
    use core_graphics::window::{
        copy_window_info, kCGNullWindowID, kCGWindowBounds, kCGWindowLayer, kCGWindowListExcludeDesktopElements,
        kCGWindowListOptionOnScreenOnly, kCGWindowOwnerName,
    };

    const WATCHED: &[&str] = &[
        "Safari", "Google Chrome", "Microsoft Edge", "Firefox", "Arc", "Brave Browser", "Opera",
        "QuickTime Player", "TV", "IINA", "VLC", "Infuse", "腾讯视频", "爱奇艺", "优酷", "哔哩哔哩", "bilibili",
        "Keynote", "Microsoft PowerPoint", "WPS Office", "zoom.us", "腾讯会议", "Microsoft Teams", "飞书", "Lark",
    ];

    fn number(dict: &CFDictionary<CFString, CFType>, key: &str) -> Option<f64> {
        dict.find(CFString::new(key)).and_then(|v| v.downcast::<CFNumber>()).and_then(|n| n.to_f64())
    }

    pub fn fullscreen_media_active() -> bool {
        let Some(windows) = copy_window_info(
            kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements,
            kCGNullWindowID,
        ) else {
            return false;
        };
        let displays: Vec<(f64, f64, f64, f64)> = CGDisplay::active_displays()
            .unwrap_or_default()
            .into_iter()
            .map(|id| {
                let b = CGDisplay::new(id).bounds();
                (b.origin.x, b.origin.y, b.size.width, b.size.height)
            })
            .collect();
        let (layer_key, owner_key, bounds_key) =
            unsafe { (CFString::wrap_under_get_rule(kCGWindowLayer), CFString::wrap_under_get_rule(kCGWindowOwnerName), CFString::wrap_under_get_rule(kCGWindowBounds)) };

        // 列表按前后顺序排:第一个普通层(layer 0)的窗口就是前台程序的
        for item in windows.iter() {
            let dict: CFDictionary<CFString, CFType> = unsafe { CFDictionary::wrap_under_get_rule(*item as _) };
            let layer = dict.find(&layer_key).and_then(|v| v.downcast::<CFNumber>()).and_then(|n| n.to_i64());
            if layer != Some(0) {
                continue;
            }
            let owner = dict
                .find(&owner_key)
                .and_then(|v| v.downcast::<CFString>())
                .map(|s| s.to_string())
                .unwrap_or_default();
            let Some(bounds) = dict.find(&bounds_key).and_then(|v| v.downcast::<CFDictionary>()) else {
                return false;
            };
            let bounds: CFDictionary<CFString, CFType> = unsafe { CFDictionary::wrap_under_get_rule(bounds.as_concrete_TypeRef()) };
            let (Some(x), Some(y), Some(w), Some(h)) =
                (number(&bounds, "X"), number(&bounds, "Y"), number(&bounds, "Width"), number(&bounds, "Height"))
            else {
                return false;
            };
            let full = displays
                .iter()
                .any(|d| (d.0 - x).abs() < 2.0 && (d.1 - y).abs() < 2.0 && (d.2 - w).abs() < 2.0 && (d.3 - h).abs() < 2.0);
            return full && WATCHED.iter().any(|name| owner == *name);
        }
        false
    }
}

#[cfg(windows)]
mod imp {
    use windows::core::PWSTR;
    use windows::Win32::Foundation::{CloseHandle, RECT};
    use windows::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST};
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowRect, GetWindowThreadProcessId};

    const WATCHED: &[&str] = &[
        "chrome.exe", "msedge.exe", "firefox.exe", "brave.exe", "opera.exe", "arc.exe", "360se.exe", "qqbrowser.exe",
        "vlc.exe", "potplayermini64.exe", "potplayermini.exe", "mpc-hc64.exe", "wmplayer.exe", "video.ui.exe",
        "microsoft.media.player.exe", "qqlive.exe", "iqiyi.exe", "youku.exe", "bilibili.exe", "cloudmusic.exe",
        "powerpnt.exe", "wpp.exe", "wps.exe", "zoom.exe", "wemeetapp.exe", "ms-teams.exe", "teams.exe", "feishu.exe",
        "lark.exe",
    ];

    pub fn fullscreen_media_active() -> bool {
        unsafe {
            let hwnd = GetForegroundWindow();
            if hwnd.is_invalid() {
                return false;
            }
            let mut rect = RECT::default();
            if GetWindowRect(hwnd, &mut rect).is_err() {
                return false;
            }
            let monitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
            let mut info = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
            if !GetMonitorInfoW(monitor, &mut info).as_bool() {
                return false;
            }
            let m = info.rcMonitor;
            if rect.left > m.left || rect.top > m.top || rect.right < m.right || rect.bottom < m.bottom {
                return false;
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            let Ok(process) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
                return false;
            };
            let mut buf = [0u16; 1024];
            let mut len = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len).is_ok();
            let _ = CloseHandle(process);
            if !ok {
                return false;
            }
            let path = String::from_utf16_lossy(&buf[..len as usize]);
            let exe = path.rsplit(['\\', '/']).next().unwrap_or_default().to_lowercase();
            WATCHED.contains(&exe.as_str())
        }
    }
}

#[cfg(not(any(target_os = "macos", windows)))]
mod imp {
    pub fn fullscreen_media_active() -> bool {
        false
    }
}
