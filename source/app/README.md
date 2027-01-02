# The Mac app

Install `Factory.app`, or update it, with one command:

```bash
curl -fsSL https://raw.githubusercontent.com/pedromvgomes/agentic-toolkit-factory/main/source/app/install.sh | sh
```

[The script](install.sh) needs an Apple silicon Mac, and no administrator. It downloads the highest
release of the app, checks its signature and puts it in `~/Applications`, which it creates, also when
that version is already there. To install it in another folder that you can write to, such as one that
already holds it, name the folder: `... | FACTORY_APP_FOLDER=/Applications sh`. An app that is open quits and opens again. It does not replace an
app with an older release: to go back on purpose, remove `Factory.app` and run the command again.

macOS may ask whether the terminal may change other apps. Allow it: the setting is in System Settings,
Privacy & Security, App Management.

From then on the app updates itself. A release looks for a newer one when it starts and every six
hours, and offers it in the menu bar and in Settings, which also has "Check now". Nothing is downloaded
before you click, and then the app installs the version and restarts. An account that cannot write to
the app's folder or to `Factory.app` is asked for an administrator's password. When the app cannot be replaced, the menu
bar says the update failed, and Settings says why and gives the command above, to run from an account that can write to
both the app's folder and `Factory.app`. Settings shows only with mock data on or once signed in. When the app is not in `~/Applications`, the
command it gives names the app's folder. A release that has no updater is updated with that command.
[ADR 0020](../../docs/adr/0020-the-mac-app-updates-itself-with-tauris-updater.md) says why.

`Factory.app` is for Apple silicon Macs. It shows the web UI, on mock data or signed in to the Factory's
server with Google ([how to set that up](../../docs/google-sign-in.md)). It has three parts:

| Part | What it is |
|---|---|
| [`ui`](ui/README.md) | the pages in the window and in the menu bar's panel, which also run in a browser |
| [`shell`](shell) | a Rust program on Tauri: the window, the menu bar icon with the count of what waits and its panel, notifications, "Open at login", updates, and the daemon's process |
| [`daemon`](daemon) | a Go program that answers the [REST API contract](../../contracts/rest-api/README.md), with mock data or from the server as the signed-in account |

The shell starts the daemon in the mode of the mock data switch, gives it a new credential on its standard
input and gives the page the daemon's address and that credential. The page reads its data and sends its
actions through that daemon. Without mock data the daemon signs you in through your browser, keeps the
sign-in in the Keychain and forwards to the server that its `config.yaml` names. In a browser it calls a mock daemon that asks for no credential, which
`gmake dev-app-ui` starts beside it. Closing the window hides it, and the app
stays in the menu bar. A left click on the icon opens the notification center, a panel with what needs you,
what runs and, on its Activity tab, what happened, without bringing Factory forward, and a right click opens
the menu. "Quit Factory" there, or Command-Q, ends the app and the daemon.
[ADR 0026](../../docs/adr/0026-the-menu-bars-center-is-a-non-activating-panel.md) says why the panel is an
`NSPanel`.
[ADR 0018](../../docs/adr/0018-the-tray-app-starts-the-daemon-and-hands-it-a-credential.md) says why.

## Actions in the panel

From the panel you answer a session's choice question, send a stopped pull request for fixes, and pause or
resume dispatch, each with one press. Merge, Queue, Queue again, allowing more passes and Stop ask first in a
dialog. Queuing vouches for the item's body, which the panel does not show: the dialog says so and links to
the item. [The web UI](ui/README.md#the-menu-bar-panel) has the details. The server in `source/server` serves
none of these actions, so they work on mock data, where the mock daemon remembers their effects until it ends
or starts over.

## Notifications

While the app runs, also with its window closed, the menu bar shows beside the icon how many items wait in
the inbox, and a new item gives a macOS notification. A click on it opens the page that shows the item.
macOS asks once whether the app may notify; System Settings, Notifications changes the answer, and without
the permission there is only the count. Settings in the app says which kinds notify and sets quiet hours.

The first inbox after a sign-in, or after the daemon starts on mock data, notifies nothing. More than three
new items at once give one summary, as do the items that arrive in quiet hours, when those end. A
notification goes away when its item waits no more, and all of them at sign-out and at a change of the mock
data switch. The daemon keeps which of the waiting items it has handled in `notifications.json` beside
`config.yaml`, so an item notifies once for as long as it waits; signing out deletes the file.

The daemon learns that the inbox changed over a WebSocket to the server
([ADR 0025](../../docs/adr/0025-the-server-signals-the-apps-over-a-websocket.md)), which the server in
`source/server` does not serve. On mock data, the "Mock data" label at the top of the window holds the
controls that change the data: "Something new needs you" adds an item, "Settle it elsewhere" settles one,
"Settle everything" empties the inbox, "GitHub stops answering" and "GitHub answers again" take GitHub away and
back, and "Start over" puts the data back as it was at the start.

## Build it

Every command runs at the root of the repository. `gmake` is GNU Make 4.3 or newer.

A Mac needs Apple silicon, Xcode's command line tools, `brew install make`, Go, Node.js, pnpm and a
Rust toolchain for `aarch64-apple-darwin`. The versions are in `go.mod` of `daemon`, in
`package.json` of `ui` and in `rust-version` of `shell/Cargo.toml`.

```bash
gmake install-app-ui
gmake build-app
gmake smoke-app
gmake smoke-app-install
```

`build-app` writes `source/app/shell/target/release/bundle/macos/Factory.app`, signs it ad hoc and
packs it as `source/app/shell/target/factory-app_darwin_arm64.tar.gz`, with its SHA-256 in
`checksums.txt` beside it. Its inputs:

| Input | Does |
|---|---|
| `APP_VERSION=1.2.3` | names the version of the app and its daemon, `0.0.0-dev` when not given. `0.0.0` and `0.0.0-dev` never look for updates |
| `APP_INSPECTOR=1` | adds the web inspector |

`smoke-app` starts the built app with a home folder of its own, and checks that its daemon refuses a
caller with no credential and ends with the app. `smoke-app-install` installs the built app into a
temporary folder, starts it and installs it again, and checks that the first one ends and the settings
stay. It takes the same `APP_VERSION` as the build.

To install a build made on the Mac, which needs no signature:

```bash
sh source/app/install.sh source/app/shell/target
```

`gmake test-app-install` tests the script, on Linux and on a Mac. `gmake test-app-sign-release` tests
[`sign_release.sh`](sign_release.sh), which signs a release's files. It needs minisign, on `PATH` or
named in `MINISIGN`, and `jq`.

On a Mac, `gmake build-app-update-try-out` builds versions 0.0.1 and 0.0.2 with a throwaway key and a
local address for updates, which `build-app` cannot be given. It needs `brew install minisign`, and
prints the steps that update one to the other.

On Linux, `build-app`, `smoke-app` and `smoke-app-install` do not run. These do, with the Rust
components `clippy` and `rustfmt`, and Tauri's packages installed:

```bash
sudo apt-get install libwebkit2gtk-4.1-dev libxdo-dev libayatana-appindicator3-dev librsvg2-dev
gmake install-app-ui
gmake build-app-shell test-app-shell
```

## Try a pull request's build

CI builds the app for each pull request as a release does, as version `0.0.0`, in the job
`build / release build (source/app) / app`, and keeps it for 7 days as the artifact
`toleo-assets-source-app`. **A pull request's build runs that pull request's code as you.**

Fetch it with `gh`: macOS quarantines what a browser downloads. In a clone of the repository, with the
pull request's number:

```bash
number=123
commit="$(gh pr view "$number" --json headRefOid --jq .headRefOid)"
gh run list --workflow ci-orchestration.yml --commit "$commit" --event pull_request
```

Take the id of a run that built the app:

```bash
run=123456789
folder="$(mktemp -d)"
gh run download "$run" --name toleo-assets-source-app --dir "$folder"
sh source/app/install.sh "$folder/source/app/v0.0.0"
```

## Release it

[toleo](https://github.com/pedromvgomes/toleo) releases the app as the module `source/app`, on a
version of its own, with tags `source/app/vX.Y.Z`. On a clean `main` that is up to date with `origin`:

```bash
toleo release
```

It opens a release pull request. Merging it builds the app on a macOS runner, tags it, signs it and
publishes a GitHub Release with these files:

| File | Read by |
|---|---|
| `factory-app_darwin_arm64.tar.gz` | `install.sh` and the app |
| `checksums.txt` and `checksums.txt.minisig` | `install.sh` |
| `latest.json` | the app: the version and the archive's signature |
| `factory-app_darwin_arm64.tar.gz.minisig` | the signature that `latest.json` holds, as a file |

A commit counts for the app when it touches `source/app` outside `daemon`. After a change to `daemon`,
`contracts/rest-api` or `source/brand` alone, `toleo status` calls the app clean. To release it as a
new patch version:

```bash
toleo release --force source/app
```

### The release key

The ship stage ([`toleo-ship.yml`](../../.github/workflows/toleo-ship.yml)) signs with
[minisign](https://jedisct1.github.io/minisign/) through [`sign_release.sh`](sign_release.sh):
`checksums.txt`, with the tag as the signed comment, and the archive, with `version:X.Y.Z`. It uploads
both signatures and `latest.json` to the draft Release. `install.sh` installs a release only when the
first verifies with its `public_key` and names the version it installs. The app installs one only when
the second verifies with `plugins.updater.pubkey` in `shell/tauri.conf.json` and names the version.
While either key is missing, the ship stage fails and the Release stays a draft, and while `public_key`
is empty, the script installs only a build in a folder.

The owner makes the key once, on their own machine (`brew install minisign`), outside the repository:

```bash
minisign -G -W -p factory-app.pub -s factory-app.key
```

`-W` makes a key without a password, which the sign step needs.

1. In the repository's settings, under Environments, make the environment `release` and limit its
   deployment branches to `main`.
2. Store the whole secret key file as the secret `MINISIGN_KEY` of that environment:

   ```bash
   gh secret set MINISIGN_KEY --env release <factory-app.key
   ```

3. Put the second line of `factory-app.pub`, the one that starts with `RW`, between the quotes of
   `public_key=""` in `install.sh`, and the output of `openssl base64 -A -in factory-app.pub` in
   `plugins.updater.pubkey` of `shell/tauri.conf.json`. Merge both to `main`.
4. Move `factory-app.key` to offline storage, or delete it. GitHub does not show a secret again, so
   without a copy a lost secret means a new key.

A new key replaces both halves. The script then refuses the releases the old key signed, so make a
release right after. An installed app refuses the new key's releases: install the next one with the
script. To finish a release that failed while a half was missing, run the `toleo` workflow
from `main`.

## Checks on a Mac

CI does not prove how the app looks or that it opens at login. The maintainer checks these with CI's
build before merging a change to the app. The screens to compare with are under
[Browser tests and pictures](ui/README.md#browser-tests-and-pictures).

1. **Look.** The app opens from Finder with no warning. Sign-in, Floor, Repositories and Settings look
   as in the pictures, in light and dark, and the window moves by its top. The window buttons sit well over both
   the sidebar (in Settings) and the sign-in bar. The menu bar icon is the size of its neighbours. On mock data,
   "Settle everything" and "GitHub stops answering", under the "Mock data" label, show the floor with nothing
   waiting and offline, and "Start over" brings the first data back.
2. **The daemon.** This needs a build made on the Mac with `gmake build-app APP_INSPECTOR=1`. Turn
   mock data on, open the web inspector from the page's context menu and paste this in its console:

   ```js
   const { address, credential } = await window.__TAURI_INTERNALS__.invoke('connection')
   const answer = await fetch(`${address}/api/v1/version`, { headers: { Authorization: `Bearer ${credential}` } })
   console.log(address, answer.status, await answer.json())
   ```

   The status is 200. The same address followed by `/api/v1/version` is refused in Safari, and with
   `curl -i`.
3. **Window and quit.** The window closes and comes back from the menu bar, from the Dock and by opening
   the app again. Closing it while it is full screen, and while it is still going into or out of full
   screen, hides it and leaves no empty screen behind. Reopened after each, also before the animation
   has ended, it stays open when it leaves full screen, and closes again. After "Quit Factory",
   `pgrep -f agtk-factory-app-daemon` prints nothing.
4. **Open at login.** Turned on in Settings, it opens the app after logging out and in.
5. **A second build.** Installed with the script over the first while that one is open, the app quits
   and opens again, with no warning and no password. It keeps mock data, the appearance, the choice of
   repositories and "Open at login", and Settings shows the second build's version for the app and the daemon.
6. **The choice of repositories.** On mock data, with two of the three repositories chosen at the top of the
   sidebar, "Quit Factory" and opening the app again leaves the same two chosen.
7. **GitHub on mock data.** "Reconnect…" in Settings opens no browser, and the app says "On mock data, GitHub
   is not opened."

CI's build is version `0.0.0`, which never looks for updates, so these need other builds:

8. **Replacing itself**, before merging a change to how the app updates. Follow the steps that
   `gmake build-app-update-try-out` prints. 0.0.1 quits and 0.0.2 opens, with at most one daemon.
9. **A released update**, once two releases with the updater exist. Install the older with
   `sh source/app/install.sh <folder>`, where the folder holds its archive and `checksums.txt`,
   click the update, and see the newer version running with its settings kept, one daemon, and no prompt
   that stops it. Do it again with an older app that "Open at login" started: turn that on, log out
   and in, then click the update. The newer version opens by itself.

### Signing in

These need a Google client, the settings of the server and `gmake dev-server` running, as
[the runbook](../../docs/google-sign-in.md) says, with `server.url` set to the `api` program there,
`http://localhost:8787`. They prove the sign-in against that local server.

0. **No settings.** With no `config.yaml`, and mock data off, the app opens on Sign-in, which names the
   file and what it does not set. Signing in says the same, and opens no browser.
1. **Sign in.** With the file written and the app quit and opened again, signing in opens the browser and
   the app shows its window: the server accepts the account. Sign out in Settings, sign in with another
   Google account, one that is a test user of the consent screen, and the app says it is not allowed.
2. **Renewal.** Signed in as the allowed account, close the window for more than an hour. Reopened, the
   app reads from the server with no browser: it stays signed in, and `dev-server` logs the reads with
   status 501, not 401.
3. **A newer build.** Signed in, install a newer build over the app. It is still signed in, and macOS asks
   nothing.

### Notifications

CI does not prove anything about notifications. These use CI's build, installed with the script, which is
signed ad hoc, on mock data. The mock starts with quiet hours and with "Ready to merge" off, so turn quiet
hours off in Settings first. "Something new needs you" and "Settle it elsewhere" are under the "Mock data"
label.

1. **Permission.** A first start asks whether Factory may notify. Refused, the count shows and no
   notification does. Allowed in System Settings, the next new item notifies.
2. **Banners.** A new item gives a banner with the type, the repository and number, and the title, with the
   window in front, behind another app, and with every window of the app closed.
3. **The count.** It stands beside the menu bar icon, reads well in light and dark, follows each change and
   is gone at zero.
4. **Removal.** Settling the item that was added takes its notification away. Turning mock data off takes
   all of them away, as does "Settle everything".
5. **A click while the app runs** opens the window on the item's page, also from a closed window.
6. **A click that starts the app.** After "Quit Factory", a click on a notification left in Notification
   Center opens the app on the item's page.
7. **A `%` in a title** shows as written. This needs a build made on the Mac with a title in `arrivals` of
   `daemon/internal/mock/items.go` changed to hold `100% %@ %s`.
8. **Sleep.** This needs a server that serves the signals. Signed in to it, after the Mac has slept for an
   hour, a new item notifies without a click in the app.

### The menu bar panel

CI does not prove how the panel behaves. These use CI's build, on mock data.

1. **Clicks.** A left click on the icon opens the panel and a second one closes it. A right click opens the
   menu, and closes an open panel.
2. **Place.** With two displays, the panel opens under the icon that was clicked, on its display, and stays
   inside it.
3. **Closing.** Esc closes it, and so do a click elsewhere and a second click on the icon. "Open Factory",
   "Settings" and an item's button that opens its page, such as "Look" or "Read", close it and open the window,
   on Settings or on the item's page.
4. **Another app.** With another app in front, that app stays in front while the panel is open and takes
   clicks and keys.
5. **Full screen.** Over another app in full screen, the panel opens under the menu bar and that app stays.
6. **Hidden.** After Cmd-H on Factory, the panel opens and the window stays hidden. Its buttons that open
   the window show it.
7. **Look.** It is as in the pictures, in light and dark. No traffic lights show, and the buttons near the
   top edge, under the transparent title bar, can be clicked.
8. **Control-click** on the icon. The app does not handle it: note whether both the menu and the panel open.
9. **Signing out.** This needs a server that answers the inbox with at least one item, which
   `gmake dev-server` does not. Signed in, open the panel, see an item's title in it and close it, then sign
   out in the window and open the panel again. It shows no title from before, not even for a frame: record
   the screen and step through the recording. Do the same after a start in which the panel was not opened
   before signing out.
10. **A dialog.** Click "Merge" on an entry with the mouse, then click "Cancel". The panel stays open. Press
    Space: the same dialog opens again, so the focus went back to the button. Do the same with "Queue" and with
    "Stop" on Production.
11. **Escape with a dialog.** With a dialog open, Esc closes the dialog and the panel stays open, and a second
    Esc closes the panel. With a dialog open, click elsewhere: the panel closes, and opened again it shows no
    dialog and the entry is still there.
12. **Acting.** Answering a question, confirming a merge or a queuing, and "Have it fixed" each take the entry
    away and lower the count. A confirmed "Stop" takes the Execution out of "Running" and frees its slot.
    "Pause dispatch" shows "Paused", and "Resume dispatch" takes it away. "Start over", under the "Mock data"
    label of the window, brings everything back.
13. **The GitHub link of a dialog.** On mock data, the link in the dialog of "Queue" opens nothing, the panel
    says "On mock data, GitHub is not opened." and the dialog stays. Opening the link needs a server that
    serves the inbox and the Backlog, which `gmake dev-server` does not. Signed in to one, the link opens the
    browser and the panel closes; opened again, "Queue" reads the item afresh.
14. **Activity.** The "Activity" tab lists the events newest first and scrolls with the foot of the panel in
    place. On mock data, a reference such as `pedromvgomes/agentic-toolkit#466` opens nothing and the panel
    says "On mock data, GitHub is not opened." Opening it needs a server that serves the events, which
    `gmake dev-server` does not. Signed in to one, a reference opens the browser and the panel closes.

## "The app could not start"

When the daemon ends by itself three times within a minute, the app stops starting it, and the window
shows "The app could not start:" and the daemon's last error line. To try again, choose "Open Factory"
in the menu bar icon's menu, click the app in the Dock or open it again.

If it keeps failing on mock data, choose "Turn mock data off" on that screen. The app then starts the
daemon without mock data and shows the sign-in screen. Without mock data the button is "Try again".
