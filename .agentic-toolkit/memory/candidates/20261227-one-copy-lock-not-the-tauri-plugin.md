---
about: "Why the Mac app keeps to one copy with its own lock and not tauri-plugin-single-instance"
saw:
  - source/app/shell/src/only_copy.rs
  - source/app/shell/src/main.rs
---

`tauri-plugin-single-instance` 2.5.5 uses a fixed socket path in the shared `/tmp` on macOS, takes no
other, and ends the app when anything answers there, so another account on the Mac can keep the app from
opening. Checking who owns the path first does not close it: the check and the plugin's connect are
apart, and a hard link keeps the owner of the file it leads to.

`claim` in `source/app/shell/src/only_copy.rs` therefore takes a lock in the app's own configuration
folder. The lock alone decides which copy stays; the socket beside it only asks that copy to show its
window, and on macOS its path must stay under about 104 bytes.
