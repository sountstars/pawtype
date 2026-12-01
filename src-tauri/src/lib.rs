mod agent;
mod input;
mod sound;
mod system;

use tauri::{Emitter, Manager};

pub fn run() {
    tauri::Builder::default()
        // 必须第一个注册:再次打开 App 时不起第二只猫,而是把设置窗口叫出来
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            let _ = app.emit_to("main", "open-settings", ());
        }))
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .manage(sound::SoundPlayer::start())
        .invoke_handler(tauri::generate_handler![
            sound::set_sound_config,
            sound::play_sound,
            system::input_permission,
            system::open_input_settings,
            system::fullscreen_media_active,
            system::platform_name,
            agent::agent_hook_status,
            agent::agent_hook_install,
            agent::agent_hook_uninstall,
        ])
        .setup(|app| {
            // mac:不在程序坞显示图标,只留菜单栏的猫头
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            input::start(app.handle().clone());
            // AI 编程助手的状态:hook 把事件发到本机端口,转给猫
            app.manage(agent::start(app.handle().clone()));
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("PawType 启动失败");
}
