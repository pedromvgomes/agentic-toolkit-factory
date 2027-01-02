---
name: macos-shell-code-typechecks-on-linux-with-stub-cc
kind: gotcha
description: The Mac shell's macOS-only code can be type-checked on Linux by cross-checking with a stand-in cc and ar that write empty objects.
anchors:
  - path: source/app/shell/Cargo.toml
    blob: 00a0286952f0
  - path: source/app/shell/src/panel.rs
    blob: 2f7001ed0b1c
confidence: suspect
---

Code under `cfg(target_os = "macos")` in the shell (`source/app/shell/src/panel.rs:11`,
`source/app/shell/src/notifications.rs:10`, `source/app/shell/Cargo.toml:32`) is not compiled when
building for Linux.

Reported, not re-run during curation: `cargo check --tests` and
`cargo clippy --all-targets -- -D warnings` with `--target aarch64-apple-darwin` type-check it on
Linux when a stand-in `cc` and `ar` that write empty objects are used, because Linux `cc` rejects
`-arch` while building the first Objective-C dependency. Nothing is linked or run.
