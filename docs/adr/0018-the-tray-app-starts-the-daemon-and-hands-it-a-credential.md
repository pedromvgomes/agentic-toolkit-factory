# The tray app starts the daemon and hands it a credential

The Tauri app of [ADR 0017](0017-the-mac-app-is-a-tauri-shell-installed-by-script.md) stays in the
menu bar with its window closed, and starts the daemon of
[ADR 0016](0016-the-mac-apps-daemon-owns-the-sign-in.md) as its child. At each start it makes a random
credential and writes it to the daemon's standard input, which it keeps open. The daemon answers only
requests that carry the credential, and ends when that input closes, so quitting or losing the app never
leaves a daemon behind. The app gives the page the daemon's address and the credential, and the page
calls the daemon itself.

A daemon run by launchd was rejected: it needs a credential on disk, a service to install and remove, and
a check that app and daemon are the same version, and it outlives the app only to have nothing to show a
notification with. An app that forwards the page's requests was rejected: a script injected into the page
could use the API in either design, and a browser on Linux, where the page is developed and tested, has no
app to forward for it.

Consequences: quitting the app stops everything until it is opened again. The page holds a credential, one
that works on this machine only and ends with the daemon, and never the Google token.
