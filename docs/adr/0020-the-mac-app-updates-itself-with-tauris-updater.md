# The Mac app updates itself with Tauri's updater

The app looks for a newer release of itself, says so, and installs it and restarts when the maintainer
clicks, with Tauri's updater (`tauri-plugin-updater`), as [tumika](https://github.com/tumika/tumika)
does. It chooses the release as `install.sh` does, the highest `source/app/vX.Y.Z` GitHub lists, and
hands the updater that release's `latest.json`. The release key of
[ADR 0017](0017-the-mac-app-is-a-tauri-shell-installed-by-script.md) signs the archive too, and the
updater requires the signature to name the version, because `latest.json` is not signed. The script
stays, for the first install.

The app running a copy of `install.sh` from its bundle was rejected: the script quits the app, which is
the one that started it.

Consequences: the public key is in two files, `install.sh` and `tauri.conf.json`, and an installed app
accepts only the key it was built with, so after a change of key the script installs the next release.
The updater runs no `codesign` check. An account that cannot write to the app or its folder is asked for an
administrator's password. A release without an updater cannot update itself.
