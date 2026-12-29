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
The updater runs no `codesign` check. When the account may not replace the app, it asks for an
administrator's password and moves the new app as root from a folder where any program of that account
can exchange it. So the app refuses the update, before it downloads anything, when the account cannot
write to both the app and the folder it is in. Such an account updates from another one, as with the
script. A release without an updater cannot update itself.
