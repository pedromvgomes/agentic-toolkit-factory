---
description: Start every process of the Mac app's shell through the one locked `spawn` in `daemon.rs`
---
# Start every process of the Mac app's shell through the one locked `spawn` in `daemon.rs`

macOS creates a pipe and keeps it from other processes in two steps. A process started between them
holds the daemon's standard input open after the app is gone, so the daemon never ends.

## Applies to

Code in `source/app/shell/src/` that runs in the app and starts a process, directly or through a crate.

## Example

`spawn(Command::new(program).args(arguments))`, never `.spawn()`, `.status()` or `.output()` on the
`Command` itself. Work that starts processes by itself, as the updater does, runs inside
`in_place_of_spawn`.
