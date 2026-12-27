//! The Factory's Mac app: a window with the web UI, an icon in the menu bar, and the daemon it runs.

mod daemon;
mod settings;

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard, Once, OnceLock};
use std::time::Duration;

use serde::Serialize;
use tauri::image::Image;
use tauri::menu::MenuBuilder;
use tauri::tray::TrayIconBuilder;
use tauri::webview::PageLoadEvent;
use tauri::{App, AppHandle, Manager, RunEvent, State, Theme, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_autostart::ManagerExt;

use daemon::{Connection, Limits, Supervisor};
use settings::{Appearance, Settings};

/// The window's label, which `capabilities/main.json` names too.
const WINDOW: &str = "main";

/// How long the daemon may take to say its version. The page draws nothing until then.
const VERSION_PATIENCE: Duration = Duration::from_secs(3);

struct Shell {
    settings: Mutex<Settings>,
    settings_file: PathBuf,
    daemon: PathBuf,
    daemon_version: OnceLock<String>,
    supervisor: Supervisor,
}

impl Shell {
    /// Saves the settings with `change` applied. They stay locked while the guard lives, so what
    /// follows from two changes happens in the order they were saved in.
    fn change(
        &self,
        change: impl FnOnce(&mut Settings),
    ) -> Result<MutexGuard<'_, Settings>, String> {
        let mut settings = self.settings.lock().unwrap();
        let mut changed = settings.clone();
        change(&mut changed);
        changed
            .save(&self.settings_file)
            .map_err(|error| format!("The settings could not be saved: {error}"))?;
        *settings = changed;
        Ok(settings)
    }

    /// The daemon's version, or "unknown" when it cannot be read, which the next call tries again.
    fn daemon_version(&self) -> &str {
        if self.daemon_version.get().is_none()
            && let Some(version) = daemon::version(&self.daemon, VERSION_PATIENCE)
        {
            let _ = self.daemon_version.set(version);
        }
        self.daemon_version.get().map_or("unknown", String::as_str)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HostState {
    #[serde(flatten)]
    settings: Settings,
    open_at_login: bool,
    versions: Versions,
}

#[derive(Serialize)]
struct Versions {
    app: String,
    daemon: String,
}

#[tauri::command(async)]
fn read_state(app: AppHandle, shell: State<'_, Shell>) -> Result<HostState, String> {
    if let Some(line) = shell.supervisor.failure() {
        return Err(line);
    }
    let settings = shell.settings.lock().unwrap().clone();
    Ok(HostState {
        settings,
        open_at_login: app
            .autolaunch()
            .is_enabled()
            .map_err(|error| error.to_string())?,
        versions: Versions {
            app: app.package_info().version.to_string(),
            daemon: shell.daemon_version().to_owned(),
        },
    })
}

/// The window loads again once the daemon runs or has ended.
#[tauri::command(async)]
fn set_mock_data(on: bool, shell: State<'_, Shell>) -> Result<(), String> {
    let _settings = shell.change(|settings| settings.mock_data = on)?;
    shell.supervisor.want(on);
    Ok(())
}

#[tauri::command(async)]
fn set_appearance(
    appearance: Appearance,
    window: tauri::WebviewWindow,
    shell: State<'_, Shell>,
) -> Result<(), String> {
    let _settings = shell.change(|settings| settings.appearance = appearance)?;
    window
        .set_theme(theme(appearance))
        .map_err(|error| error.to_string())
}

#[tauri::command(async)]
fn set_open_at_login(on: bool, app: AppHandle) -> Result<(), String> {
    let login = app.autolaunch();
    if on { login.enable() } else { login.disable() }.map_err(|error| error.to_string())
}

#[tauri::command(async)]
fn connection(shell: State<'_, Shell>) -> Option<Connection> {
    shell.supervisor.connection()
}

/// The native window's theme, or none to follow the system.
fn theme(appearance: Appearance) -> Option<Theme> {
    match appearance {
        Appearance::System => None,
        Appearance::Light => Some(Theme::Light),
        Appearance::Dark => Some(Theme::Dark),
    }
}

fn main() {
    let context = tauri::generate_context!();
    let login_item = &context.config().identifier;
    let autostart = tauri_plugin_autostart::Builder::new()
        .app_name(login_item)
        .build();
    tauri::Builder::default()
        // First, so that a second copy of the app ends before it does anything else.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            show_window(app);
        }))
        .plugin(autostart)
        .invoke_handler(tauri::generate_handler![
            read_state,
            set_mock_data,
            set_appearance,
            set_open_at_login,
            connection
        ])
        .setup(set_up)
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                close(window);
            }
        })
        .build(context)
        .expect("start the app")
        .run(|app, event| match event {
            #[cfg(target_os = "macos")]
            RunEvent::Reopen { .. } => show_window(app),
            // Every way to quit ends here, logging out included, before the process does.
            RunEvent::Exit => app.state::<Shell>().supervisor.quit(),
            _ => {}
        });
}

/// Whether the window hides once it has left full screen.
static HIDE_DUE: AtomicBool = AtomicBool::new(false);

/// Hides the window, after it has left full screen, because hiding it there leaves an empty Space.
/// While a hide is due the exit may be running, when `is_fullscreen` is already false.
fn close(window: &tauri::Window) {
    #[cfg(target_os = "macos")]
    if HIDE_DUE.load(Ordering::Relaxed) || window.is_fullscreen().unwrap_or(false) {
        HIDE_DUE.store(true, Ordering::Relaxed);
        // While the window is still entering full screen, tao leaves it once it has entered.
        let _ = window.set_fullscreen(false);
        return;
    }
    let _ = window.hide();
}

/// Hides the window at the end of each exit from full screen that a hide waits for. The observer
/// stays for good, as the window does.
#[cfg(target_os = "macos")]
fn hide_after_full_screen(window: tauri::WebviewWindow) -> tauri::Result<()> {
    use objc2_app_kit::{NSWindow, NSWindowDidExitFullScreenNotification};
    use objc2_foundation::NSNotificationCenter;

    let ns_window = window.ns_window()?.cast::<NSWindow>();
    let left = block2::RcBlock::new(move |_| {
        if HIDE_DUE.swap(false, Ordering::Relaxed) {
            let _ = window.hide();
        }
    });
    // SAFETY: the pointer is to the live window, and AppKit posts its notifications on the main
    // thread, where the block is made and stays.
    unsafe {
        NSNotificationCenter::defaultCenter().addObserverForName_object_queue_usingBlock(
            Some(NSWindowDidExitFullScreenNotification),
            Some(&*ns_window),
            None,
            &left,
        );
    }
    Ok(())
}

fn set_up(app: &mut App) -> Result<(), Box<dyn std::error::Error>> {
    let settings_file = app.path().app_config_dir()?.join("settings.json");
    let settings = Settings::load(&settings_file);
    let mock_data = settings.mock_data;
    let daemon = std::env::current_exe()?.with_file_name("agtk-factory-app-daemon");
    let handle = app.handle().clone();
    app.manage(Shell {
        settings: Mutex::new(settings),
        settings_file,
        supervisor: Supervisor::new(daemon.clone(), Limits::default(), move || {
            load_window(&handle);
        }),
        daemon,
        daemon_version: OnceLock::new(),
    });
    add_menu_bar_icon(app)?;
    // The first window opens when this is settled.
    app.state::<Shell>().supervisor.want(mock_data);
    Ok(())
}

fn add_menu_bar_icon(app: &App) -> tauri::Result<()> {
    let menu = MenuBuilder::new(app)
        .text("open", "Open Factory")
        .text("quit", "Quit Factory")
        .build()?;
    TrayIconBuilder::new()
        .icon_templated(menu_bar_image())
        .menu(&menu)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => show_window(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .build(app)?;
    Ok(())
}

/// The 18-point mark in the middle of a 22-point square, at two pixels a point. macOS scales a menu
/// bar image to 22 points in height, so the mark alone would be drawn too large.
fn menu_bar_image() -> Image<'static> {
    const SIDE: usize = 44;
    let mark = tauri::include_image!("icons/menu-bar@2x.png");
    let width = mark.width() as usize;
    let margin = (SIDE - width) / 2;
    let mut pixels = vec![0; SIDE * SIDE * 4];
    for (y, row) in mark.rgba().chunks(width * 4).enumerate() {
        let start = ((y + margin) * SIDE + margin) * 4;
        pixels[start..start + row.len()].copy_from_slice(row);
    }
    Image::new_owned(pixels, SIDE as u32, SIDE as u32)
}

/// Loads the page again, in a new window the first time. It returns at once, because the main thread
/// may be waiting for the supervisor to quit.
fn load_window(app: &AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        match handle.get_webview_window(WINDOW) {
            Some(window) => window.reload(),
            None => open_window(&handle),
        }
        .expect("load the window");
    });
}

/// Opens the window, which shows once the page has loaded, so that it never shows empty.
fn open_window(app: &AppHandle) -> tauri::Result<()> {
    let appearance = app.state::<Shell>().settings.lock().unwrap().appearance;
    let first_load = Once::new();
    let _window = WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?
        .theme(theme(appearance))
        // Tauri's debug builds have the inspector unless it is switched off.
        .devtools(cfg!(feature = "inspector"))
        .on_page_load(move |window, load| {
            if load.event() == PageLoadEvent::Finished {
                first_load.call_once(|| {
                    let _ = window.show();
                    let _ = window.set_focus();
                });
            }
        })
        .build()?;
    #[cfg(target_os = "macos")]
    hide_after_full_screen(_window)?;
    Ok(())
}

/// Shows the window, and tries the daemon again if it has been given up. Before the first load there
/// is no window, and it shows by itself. A second launch can get here before `set_up` manages the
/// `Shell`, when there is no daemon to try again either.
fn show_window(app: &AppHandle) {
    if let Some(shell) = app.try_state::<Shell>() {
        shell.supervisor.retry();
    }
    HIDE_DUE.store(false, Ordering::Relaxed);
    if let Some(window) = app.get_webview_window(WINDOW) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[cfg(test)]
mod tests {
    use serde_json::Value;

    #[test]
    fn the_page_reaches_its_own_files_the_app_and_this_machine_only() {
        let config: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let security = &config["app"]["security"];
        let policy = security["csp"].as_object().unwrap();
        assert_eq!(policy["default-src"], "'self'");
        // The two that do not fall back to default-src.
        assert_eq!(policy["base-uri"], "'none'");
        assert_eq!(policy["form-action"], "'none'");
        for (directive, sources) in policy {
            for source in sources.as_str().unwrap().split(' ') {
                let allowed = match source {
                    "'self'" | "'none'" => true,
                    "data:" => directive == "img-src",
                    "'unsafe-inline'" => directive == "style-src",
                    "ipc:" | "http://127.0.0.1:*" => directive == "connect-src",
                    _ => false,
                };
                assert!(allowed, "{directive} {source}");
            }
        }
        assert_eq!(
            security["dangerousDisableAssetCspModification"],
            serde_json::json!(["style-src"])
        );
    }

    #[test]
    fn the_page_may_call_the_apps_commands_and_move_the_window_only() {
        let capability: Value =
            serde_json::from_str(include_str!("../capabilities/main.json")).unwrap();
        assert_eq!(capability["windows"], serde_json::json!([super::WINDOW]));
        assert!(capability.get("remote").is_none());
        for permission in capability["permissions"].as_array().unwrap() {
            let permission = permission.as_str().unwrap();
            // Only this app's own permissions have no prefix.
            assert!(
                !permission.contains(':')
                    || permission == "core:window:allow-start-dragging"
                    || permission == "core:window:allow-internal-toggle-maximize",
                "{permission}"
            );
        }
    }
}
