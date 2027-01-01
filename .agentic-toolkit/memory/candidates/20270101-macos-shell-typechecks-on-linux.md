---
about: "the Mac app shell's macOS-only code can be type-checked on Linux"
saw: "cargo check and clippy with --target aarch64-apple-darwin were clean for source/app/shell"
---
The code under `cfg(target_os = "macos")` in `source/app/shell/src/` is not compiled by the Linux jobs.
`cargo check --tests` and `cargo clippy --all-targets -- -D warnings` with `--target aarch64-apple-darwin`
type-check it on Linux when a stand-in `cc` and `ar` that write empty objects are used, because Linux
`cc` rejects `-arch` while building the first Objective-C dependency. Nothing is linked or run.
