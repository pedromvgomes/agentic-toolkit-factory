---
about: "tauri-plugin-updater on macOS falls back to an administrator prompt, with no option to turn it off"
saw:
  - "reading tauri-plugin-updater 2.14.1 src/updater.rs while reviewing the Mac app's self-update"
---

`Update::install` swaps the bundle with the account's rights and, on any PermissionDenied, runs the
move through `do shell script ... with administrator privileges` from a folder the account owns
(source/app/shell/Cargo.toml pins the version; source/app/shell/src/update.rs calls it). The updater
has no setting against it, and a write-access check before the download only narrows the window. The
resulting risk is listed under Accepted risks in docs/THREAT_MODEL.md.
