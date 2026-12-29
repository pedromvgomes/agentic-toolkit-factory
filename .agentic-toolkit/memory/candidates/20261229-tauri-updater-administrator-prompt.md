---
about: "tauri-plugin-updater on macOS falls back to an administrator prompt, with no option to turn it off"
saw:
  - "source/app/shell/src/update.rs"
  - "docs/THREAT_MODEL.md"
---

`Update::install` swaps the bundle with the account's rights and, on any PermissionDenied, runs the
move through `do shell script ... with administrator privileges` from a folder the account owns
(source/app/shell/Cargo.toml pins the version; source/app/shell/src/update.rs calls it). The updater
has no setting against it, and a write-access check before the download only narrows the window. The
resulting risk is listed under Accepted risks in docs/THREAT_MODEL.md.
