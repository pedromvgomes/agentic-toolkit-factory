# The Mac app

`Factory.app` is for Apple silicon Macs. It shows the web UI and runs on mock data only: it cannot
sign in. It has three parts:

| Part | What it is |
|---|---|
| [`ui`](ui/README.md) | the page in the window, which also runs in a browser |
| [`shell`](shell) | a Rust program on Tauri: the window, the menu bar icon, "Open at login", and the daemon's process |
| [`daemon`](daemon) | a Go program that answers the [REST API contract](../../contracts/rest-api/README.md) with mock data |

With mock data on, the shell starts the daemon, gives it a new credential on its standard input and
gives the page the daemon's address and that credential. The page reads its data and sends its actions
through that daemon. In a browser it calls a mock daemon that asks for no credential, which
`gmake dev-app-ui` starts beside it. Closing the window hides it, and the app
stays in the menu bar. "Quit Factory" there, or Command-Q, ends the app and the daemon.
[ADR 0018](../../docs/adr/0018-the-tray-app-starts-the-daemon-and-hands-it-a-credential.md) says why.

## Build it

Every command runs at the root of the repository. `gmake` is GNU Make 4.3 or newer.

A Mac needs Apple silicon, Xcode's command line tools, `brew install make`, Go, Node.js, pnpm and a
Rust toolchain for `aarch64-apple-darwin`. The versions are in `go.mod` of `daemon`, in
`package.json` of `ui` and in `rust-version` of `shell/Cargo.toml`.

```bash
gmake install-app-ui
gmake build-app
gmake smoke-app
```

`build-app` writes `source/app/shell/target/release/bundle/macos/Factory.app`, signs it ad hoc and
packs it as `source/app/shell/target/factory-app_darwin_arm64.tar.gz`. Its inputs:

| Input | Does |
|---|---|
| `APP_VERSION=1.2.3` | names the version of the app and its daemon, `0.0.0-dev` when not given |
| `APP_INSPECTOR=1` | adds the web inspector |

`smoke-app` starts the built app with a home folder of its own, and checks that its daemon refuses a
caller with no credential and ends with the app.

On Linux, `build-app` and `smoke-app` do not run. These do, with the Rust components `clippy` and
`rustfmt`, and Tauri's packages installed:

```bash
sudo apt-get install libwebkit2gtk-4.1-dev libxdo-dev libayatana-appindicator3-dev librsvg2-dev
gmake install-app-ui
gmake build-app-shell test-app-shell
```

## Try a pull request's build

CI builds the app for each pull request, in the job `build (mac app)`, and keeps it for 7 days as the
artifact `factory-app_darwin_arm64`. The build runs the pull request's code as you.

Fetch it with `gh`: macOS quarantines what a browser downloads. Quit Factory first. In a clone of the
repository, with the pull request's number:

```bash
number=123
commit="$(gh pr view "$number" --json headRefOid --jq .headRefOid)"
gh run list --workflow ci-orchestration.yml --commit "$commit" --event pull_request
```

Take the id of a run that built the app:

```bash
run=123456789
folder="$(mktemp -d)"
gh run download "$run" --name factory-app_darwin_arm64 --dir "$folder"
rm -rf /Applications/Factory.app
tar -xzf "$folder/factory-app_darwin_arm64.tar.gz" -C /Applications
```

## Checks on a Mac

CI does not prove how the app looks or that it opens at login. The maintainer checks these with CI's
build before merging a change to the app. The screens to compare with are under
[Browser tests and pictures](ui/README.md#browser-tests-and-pictures).

1. **Look.** The app opens from Finder with no warning. Sign-in, Floor, Repositories and Settings look
   as in the pictures, in light and dark, and the window moves by its top. The window buttons sit well over both
   the sidebar (in Settings) and the sign-in bar. The menu bar icon is the size of its neighbours.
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
5. **A second build.** Unpacked in place of the first, it keeps mock data, the appearance, the choice of
   repositories and "Open at login".
6. **The choice of repositories.** On mock data, with two of the three repositories chosen at the top of the
   sidebar, "Quit Factory" and opening the app again leaves the same two chosen.
7. **GitHub on mock data.** "Reconnect…" in Settings opens no browser, and the app says "On mock data, GitHub
   is not opened."

## "The app could not start"

When the daemon ends by itself three times within a minute, the app stops starting it, and the window
shows "The app could not start:" and the daemon's last error line. To try again, choose "Open Factory"
in the menu bar, click the app in the Dock or open it again.

If it keeps failing, choose "Turn mock data off" on that screen. The app then runs no daemon and shows
the sign-in screen.
