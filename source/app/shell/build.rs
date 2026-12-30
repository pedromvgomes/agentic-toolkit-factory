/// The commands the page may call. Each gets a permission, `allow-` and its name with dashes, which
/// `capabilities/main.json` grants. A command missing here is refused.
const COMMANDS: &[&str] = &[
    "read_state",
    "set_mock_data",
    "set_appearance",
    "set_open_at_login",
    "set_repositories",
    "open_github",
    "connection",
    "update_state",
    "check_for_update",
    "install_update",
];

fn main() {
    let manifest = tauri_build::AppManifest::new().commands(COMMANDS);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("prepare the Tauri build");
}
