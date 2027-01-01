//! The panel is macOS's. Elsewhere, where the app is only built and tested, nothing opens it.

use tauri::WebviewWindow;

pub fn make(_window: &WebviewWindow, _lost_focus: impl Fn() + Send + 'static) -> tauri::Result<()> {
    Ok(())
}

pub fn show(_window: &WebviewWindow) -> tauri::Result<()> {
    Ok(())
}

pub fn hide(_window: &WebviewWindow) -> tauri::Result<()> {
    Ok(())
}
