# The Mac app is a Tauri shell, installed by a script

The macOS app's window, menu bar item and notifications are a Tauri shell around the web UI, beside
the daemon of [ADR 0016](0016-the-mac-apps-daemon-owns-the-sign-in.md). A macOS CI runner builds the
app, and a script downloads and installs it, ad-hoc signed. The app is for the maintainer's own
machines, so there is no Apple Developer membership and no notarization.
[tumika](https://github.com/tumika/tumika) ships this way, and Tauri also builds on Linux, where a
Factory container works.

The app is a toleo module of its own, and the script installs its latest release. The script belongs to
this repository: `go.vipengele.org/update/installscript` renders one for a Go command-line tool, a single
binary, while the app is a folder that Tauri builds and that holds the daemon beside a Rust program.

A Swift shell was rejected because it is unproven here and builds only on a Mac. Notarization was
rejected because it needs a paid membership.

Consequences: nothing that needs a provisioning profile, Apple push notifications included, is
available. An ad-hoc signature differs on every build, so what macOS ties to an app's identity, such
as access to a Keychain item, does not carry over an update by itself. A browser download of the app
is quarantined; the script's download is not.
