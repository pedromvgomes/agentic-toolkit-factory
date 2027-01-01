---
description: Show, hide, place and restyle the menu bar panel through `panel.rs`, never with Tauri's window calls.
---

# Show, hide and place the menu bar panel only through `panel.rs`

The page is in an `NSPanel` that Tauri does not know, so Tauri's calls act on a window that never shows
(`docs/adr/0026-*`), and a close outside `panel.rs` leaves the page holding what it read.

## Applies to

Code in `source/app/shell/src/`, including loops over `webview_windows()`.

## Example

`panel::hide(&app)`, never `app.get_webview_window(PANEL).unwrap().hide()`.
