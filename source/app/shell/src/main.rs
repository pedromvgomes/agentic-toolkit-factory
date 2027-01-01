//! The Factory's Mac app: a window with the web UI, an icon in the menu bar, and the daemon it runs.

mod daemon;
mod github;
mod notifications;
mod only_copy;
mod panel;
mod settings;
mod update;

use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard, Once, OnceLock};
use std::time::Duration;

use serde::Serialize;
use tauri::image::Image;
use tauri::menu::{Menu, MenuBuilder, MenuItemBuilder};
use tauri::tray::{MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::webview::PageLoadEvent;
use tauri::{App, AppHandle, Manager, RunEvent, State, Theme, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_autostart::ManagerExt;

use daemon::{Connection, Limits, Supervisor};
use notifications::{Center, Page};
use panel::{Openness, PANEL};
use settings::{Appearance, Settings};
use update::Updates;

/// The window's label, which `capabilities/main.json` names too.
const WINDOW: &str = "main";

/// The menu bar icon's id.
const TRAY: &str = "menu-bar";

/// How long the daemon may take to say its version. The page draws nothing until then.
const VERSION_PATIENCE: Duration = Duration::from_secs(3);

struct Shell {
    settings: Mutex<Settings>,
    settings_file: PathBuf,
    daemon: PathBuf,
    daemon_version: OnceLock<String>,
    supervisor: Supervisor,
    updates: Updates,
    page: Mutex<Page>,
    panel: Mutex<Openness>,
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
    mock_data: bool,
    appearance: Appearance,
    /// The choice of the current mode, or none for all.
    repositories: Option<Vec<String>>,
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
    let mut settings = shell.settings.lock().unwrap().clone();
    Ok(HostState {
        mock_data: settings.mock_data,
        appearance: settings.appearance,
        repositories: settings.choice(settings.mock_data).take(),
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

/// The pages load again once the daemon of the chosen mode answers or has been given up.
#[tauri::command(async)]
fn set_mock_data(on: bool, shell: State<'_, Shell>) -> Result<(), String> {
    let _settings = shell.change(|settings| settings.mock_data = on)?;
    shell.supervisor.want(on);
    Ok(())
}

#[tauri::command(async)]
fn set_appearance(
    appearance: Appearance,
    app: AppHandle,
    shell: State<'_, Shell>,
) -> Result<(), String> {
    let _settings = shell.change(|settings| settings.appearance = appearance)?;
    for window in app.webview_windows().values() {
        window
            .set_theme(theme(appearance))
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command(async)]
fn set_open_at_login(on: bool, app: AppHandle) -> Result<(), String> {
    let login = app.autolaunch();
    if on { login.enable() } else { login.disable() }.map_err(|error| error.to_string())
}

#[tauri::command(async)]
fn set_repositories(
    names: Option<Vec<String>>,
    mock_data: bool,
    shell: State<'_, Shell>,
) -> Result<(), String> {
    let _settings = shell.change(|settings| *settings.choice(mock_data) = names)?;
    Ok(())
}

#[tauri::command(async)]
fn open_github(address: String, shell: State<'_, Shell>) -> Result<bool, String> {
    let mock_data = shell.settings.lock().unwrap().mock_data;
    github::open(&address, mock_data, github::in_the_browser)
}

#[tauri::command(async)]
fn connection(shell: State<'_, Shell>) -> Option<Connection> {
    shell.supervisor.connection()
}

#[tauri::command(async)]
fn update_state(shell: State<'_, Shell>) -> update::State {
    shell.updates.state()
}

#[tauri::command]
async fn check_for_update(app: AppHandle) -> Result<update::State, String> {
    update::check(&app).await
}

#[tauri::command(async)]
fn install_update(app: AppHandle) {
    update::install(&app);
}

/// Shows the window at `route`, or as it is without one.
#[tauri::command(async)]
fn open_screen(route: Option<String>, app: AppHandle) {
    panel::hide(&app);
    notifications::open(&app, route.as_deref().unwrap_or_default());
}

#[tauri::command(async)]
fn hide_panel(app: AppHandle) {
    panel::hide(&app);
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
        .plugin(autostart)
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            read_state,
            set_mock_data,
            set_appearance,
            set_open_at_login,
            set_repositories,
            open_github,
            connection,
            update_state,
            check_for_update,
            install_update,
            open_screen,
            hide_panel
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
            RunEvent::Exit => {
                app.state::<Shell>().supervisor.quit();
                update::start_installed(app);
            }
            _ => {}
        });
}

/// Hides the window. On its own, a full-screen window would leave its Space behind, empty, so there
/// the whole app hides, as Command-H does it. `is_fullscreen` is true from the start of the animation
/// into full screen to the end of the one out of it, as long as nothing here calls `set_fullscreen`.
fn close(window: &tauri::Window) {
    #[cfg(target_os = "macos")]
    if window.is_fullscreen().unwrap_or(false) {
        let _ = window.app_handle().hide();
        return;
    }
    let _ = window.hide();
}

fn set_up(app: &mut App) -> Result<(), Box<dyn std::error::Error>> {
    let folder = app.path().app_config_dir()?;
    let handle = app.handle().clone();
    let opened_again = move || {
        let app = handle.clone();
        // The main thread gets to it after `set_up`.
        let _ = handle.run_on_main_thread(move || show_window(&app));
    };
    // First, because two copies would each run a daemon and overwrite the other's settings.
    let Some(lock) = only_copy::claim(&folder, opened_again)? else {
        // At once: quitting through Tauri needs the `Shell`, which a second copy does not have.
        std::process::exit(0);
    };
    // Kept open for as long as the app runs, and with it the lock, which `update` releases early.
    app.manage(lock);
    let settings_file = folder.join("settings.json");
    let settings = Settings::load(&settings_file);
    let mock_data = settings.mock_data;
    let daemon = std::env::current_exe()?.with_file_name("agtk-factory-app-daemon");
    let handle = app.handle().clone();
    // A build that is run without its bundle has none, as macOS aborts it for asking.
    let center = update::bundle(&daemon)
        .is_some_and(|bundle| bundle.extension().is_some_and(|kind| kind == "app"))
        .then(|| Center::start(move |route| notifications::open(&handle, route)));
    let settled = app.handle().clone();
    let heard = app.handle().clone();
    app.manage(Shell {
        settings: Mutex::new(settings),
        settings_file,
        supervisor: Supervisor::new(
            daemon.clone(),
            Limits::default(),
            move || load_window(&settled),
            move |event| notifications::show(&heard, center, event),
        ),
        daemon,
        daemon_version: OnceLock::new(),
        updates: Updates::default(),
        page: Mutex::default(),
        panel: Mutex::default(),
    });
    add_menu_bar_icon(app)?;
    // The first window opens when this is settled.
    app.state::<Shell>().supervisor.want(mock_data);
    update::watch(app.handle());
    Ok(())
}

fn add_menu_bar_icon(app: &App) -> tauri::Result<()> {
    let menu = menu_bar_menu(app.handle())?;
    TrayIconBuilder::with_id(TRAY)
        .icon_templated(menu_bar_image())
        .menu(&menu)
        // Linux tells of no presses, and its icon opens the menu with either button.
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button,
                button_state: MouseButtonState::Down,
                ..
            } = event
            {
                panel::pressed(tray.app_handle(), button);
            }
        })
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => show_window(app),
            "update" => update::install(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .build(app)?;
    Ok(())
}

fn menu_bar_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let mut menu = MenuBuilder::new(app).text("open", "Open Factory");
    if let Some((text, enabled)) = update_item(&app.state::<Shell>().updates.state()) {
        let item = MenuItemBuilder::with_id("update", text)
            .enabled(enabled)
            .build(app)?;
        menu = menu.item(&item);
    }
    menu.text("quit", "Quit Factory").build()
}

/// The menu's item about an update: its text, and whether it can be chosen. A failed install can be
/// tried again.
fn update_item(state: &update::State) -> Option<(String, bool)> {
    match state {
        update::State::None => None,
        update::State::Available { version } => Some((format!("Install update {version}"), true)),
        update::State::Failed { version, .. } => {
            Some((format!("Update {version} failed, try again"), true))
        }
        update::State::Installing { version, .. } => {
            Some((format!("Installing update {version}…"), false))
        }
    }
}

/// Makes the menu bar's menu say what the state of the update is when the main thread gets to it. It
/// returns at once, unless it is called on the main thread.
fn show_update(app: &AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        let Some(tray) = handle.tray_by_id(TRAY) else {
            return;
        };
        if let Err(error) = menu_bar_menu(&handle).and_then(|menu| tray.set_menu(Some(menu))) {
            eprintln!("the menu bar menu could not be changed: {error}");
        }
    });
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

/// Loads the window's page and the panel's again, and makes both the first time. It returns at once,
/// because the main thread may be waiting for the supervisor to quit.
fn load_window(app: &AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        handle.state::<Shell>().page.lock().unwrap().reload();
        match handle.get_webview_window(WINDOW) {
            Some(window) => window.reload(),
            None => open_window(&handle),
        }
        .expect("load the window");
        match handle.get_webview_window(PANEL) {
            Some(panel) => panel.reload(),
            None => panel::make(&handle),
        }
        .expect("load the panel");
    });
}

/// Opens the window, which shows once the page has loaded, so that it never shows empty.
fn open_window(app: &AppHandle) -> tauri::Result<()> {
    let appearance = app.state::<Shell>().settings.lock().unwrap().appearance;
    let first_load = Once::new();
    WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?
        .theme(theme(appearance))
        // Tauri's debug builds have the inspector unless it is switched off.
        .devtools(cfg!(feature = "inspector"))
        .on_page_load(move |window, load| {
            if load.event() == PageLoadEvent::Finished {
                notifications::page_loaded(window.app_handle());
                first_load.call_once(|| {
                    let _ = window.show();
                    let _ = window.set_focus();
                });
            }
        })
        .build()?;
    Ok(())
}

/// Shows the window, and tries the daemon again if it has been given up. Before the first load there
/// is no window, and it shows by itself.
fn show_window(app: &AppHandle) {
    app.state::<Shell>().supervisor.retry();
    // A window of a hidden app does not show.
    #[cfg(target_os = "macos")]
    let _ = app.show();
    if let Some(window) = app.get_webview_window(WINDOW) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    /// A new folder for the test that calls it, with a `name` no other test uses. Every user can write
    /// the temporary folder and guess the path, so one that is already there fails the test: a link in
    /// it could lead the test to write to any file of the user who runs it.
    pub fn folder(name: &str) -> PathBuf {
        let folder = std::env::temp_dir().join(format!("factory-{}-{name}", std::process::id()));
        std::fs::create_dir(&folder).unwrap();
        folder
    }

    #[test]
    fn the_menu_offers_an_update_except_while_one_installs() {
        let version = || "1.2.3".to_owned();
        let offered = Some(("Install update 1.2.3".to_owned(), true));
        assert_eq!(update_item(&update::State::None), None);
        let available = update::State::Available { version: version() };
        assert_eq!(update_item(&available), offered);
        let failed = update::State::Failed {
            version: version(),
            reason: "no room".to_owned(),
        };
        assert_eq!(
            update_item(&failed),
            Some(("Update 1.2.3 failed, try again".to_owned(), true))
        );
        let installing = update::State::Installing {
            version: version(),
            percent: Some(40),
        };
        assert_eq!(
            update_item(&installing),
            Some(("Installing update 1.2.3…".to_owned(), false))
        );
    }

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
    fn the_windows_are_made_from_their_own_config() {
        let config: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let windows = &config["app"]["windows"];
        assert_eq!(windows[0]["label"], WINDOW);
        assert_eq!(windows[1]["label"], PANEL);
        assert_eq!(windows[1]["url"], "panel.html");
        for window in windows.as_array().unwrap() {
            assert_eq!(window["create"], false);
            assert_eq!(window["visible"], false);
        }
    }

    #[test]
    fn the_panel_may_read_open_and_close_only() {
        let capability: Value =
            serde_json::from_str(include_str!("../capabilities/panel.json")).unwrap();
        assert_eq!(capability["windows"], serde_json::json!([PANEL]));
        assert!(capability.get("remote").is_none());
        assert_eq!(
            capability["permissions"],
            serde_json::json!([
                "allow-connection",
                "allow-read-state",
                "allow-open-github",
                "allow-open-screen",
                "allow-hide-panel"
            ])
        );
    }

    #[test]
    fn the_page_may_call_the_apps_commands_and_move_the_window_only() {
        let capability: Value =
            serde_json::from_str(include_str!("../capabilities/main.json")).unwrap();
        assert_eq!(capability["windows"], serde_json::json!([WINDOW]));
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
            assert!(
                !["allow-open-screen", "allow-hide-panel"].contains(&permission),
                "{permission}"
            );
        }
    }
}
