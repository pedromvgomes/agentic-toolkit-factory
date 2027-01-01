---
name: one-copy-lock-instead-of-tauri-plugin
kind: rationale
description: "tauri-plugin-single-instance is not used: its shared /tmp socket lets another account keep the app from opening."
anchors:
  - path: source/app/shell/src/only_copy.rs
    blob: 13fa211da41f
confidence: suspect
---

`tauri-plugin-single-instance` 2.5.5 uses a fixed socket path in the shared `/tmp` on macOS, takes no other,
and ends the app when anything answers there. Checking the path's owner first does not close the hole: the
check and the plugin's connect are apart, and a hard link keeps the owner of the file it leads to.

`claim` therefore takes a lock in the app's own configuration folder (`source/app/shell/src/only_copy.rs:16-28`).
The lock alone decides which copy stays; the socket only asks that copy to show its window, and its path must
stay under about 104 bytes on macOS (`only_copy.rs:31-33`). The plugin's behaviour was not re-checked.
