# app-ui

The Mac app's web UI: React on [vipengele](https://github.com/vipengele/react)'s components, built with Vite.
The colours come from [`source/brand/palette.json`](../../brand/README.md), imported and not copied, but for
the page's colour, copied in `index.html` and `panel.html`, which shows before the script runs. The browser
suite compares both with the palette. The package is private. It needs Node 26 or later and pnpm, at the
version `packageManager` in `package.json` names.

## Try it on a Mac

It runs in a browser, Safari included, and needs no account. The commands of this repository are targets of
the `Makefile` at its root, for GNU Make 4.3 or later: `brew install make pnpm go` installs `gmake`, pnpm and
Go, which builds the mock daemon. At the root of the repository:

```bash
gmake install-app-ui
gmake dev-app-ui
```

`dev-app-ui` builds the [mock daemon](../daemon), starts it on `127.0.0.1:4710` beside the page and ends both
together. Both ports, 4710 and 5173, have to be free: the daemon admits the page only from
`http://localhost:5173`.

Open <http://localhost:5173> and choose "Try it with mock data". The mock remembers, until it ends or starts
over, the notification settings and what the [panel's actions](#the-menu-bar-panel) do. Another action, such
as adding a repository, is answered and changes nothing. The controls under the "Mock data" label change the
data. A browser cannot sign in, which only the [Mac app](../../../docs/google-sign-in.md) does, and without
mock data every read fails there with "The Factory cannot be reached." To see the window of somebody signed in
without mock data, turn mock data off, run this in the browser's console and load the page again;
`localStorage.clear()` goes back to the first start:

```js
localStorage.setItem('factory.signedIn', 'true')
```

## The menu bar panel

`panel.html` is the page of the Mac app's menu bar panel, the notification center, in `src/panel/`. It is a
second entry of the Vite build, and shows what needs the maintainer, the slots, the queue and what happened
across every repository. In a browser it is at <http://localhost:5173/panel.html>, 440 by 640 points in the
app; the browser host opens no window and hides no panel.

The Activity tab lists the events of `GET /api/v1/events`, newest first, the first page only: a pull request
merged or opened, an Execution that stopped and what was held during quiet hours. A pull request's event, and
a stopped one that names an issue, link to it on GitHub.

The panel also acts. What it offers on an entry of the inbox follows from the entry's `actions`, and a further
action is done without opening the entry:

| Action | Dialog |
|---|---|
| an option of a session's choice question. "Answer in the window…" opens the window | no |
| "Have it fixed" on a stopped pull request | no |
| "Pause dispatch" and "Resume dispatch", on Production | no |
| a merge or a release's review, when the entry's action asks to be confirmed | yes |
| "Queue", "Queue again" and "Allow N more passes" | yes |
| "Stop" on a running Execution | yes |

A dialog for a merge or a queuing reads what it acts on when it opens and sends exactly what it showed: a
refresh does not change it, and its confirm button does nothing until the read succeeds. A merge sends the
head commit of the inbox's entry, and when the read has another one the dialog says that the pull request has
new commits and sends nothing. The dialog for a
queuing links to the item and says that the panel does not show the body it vouches for. A refused action
shows the server's words beside what was pressed. Escape closes an open dialog and leaves the panel open, and
with no dialog closes the panel. A panel that closes drops its dialog and sends nothing.

The shell dispatches the event `factory:panel-shown` on the page's `window` each time it shows the panel,
and the page reads the app's state and its data again. It dispatches `factory:panel-hidden` each time it
closes the panel, and the page drops the state and the data it holds, so a closed panel has no content.

The shell also loads the page while the panel is closed, so in the app the page reads nothing when it mounts
unless `window.factoryPanelShown` is set. The shell sets it before `factory:panel-shown` and clears it before
`factory:panel-hidden`. When the page has loaded while the panel is open, the shell sends
`factory:panel-shown` again, and the flag covers a page that does not listen yet. In a browser the page reads
when it mounts.

## Check it

```bash
gmake test-app-ui           # unit tests, in jsdom
gmake build-app-ui          # checks the generated types, type checks, and writes dist/
gmake test-app-ui-browser   # builds, serves and tests the page in Chromium and WebKit, beside a mock daemon
```

jsdom lays nothing out and works out no colour or size, so no unit test checks one.
`src/vitest.setup.ts` stands in for what the components call and jsdom lacks.

## Data

Every request goes to the daemon through the client in `src/api/`, and TanStack Query keeps the answers: a
screen or the panel calls a hook of `src/api/queries.ts`, never `fetch`. An answer is read again every 30 seconds while the
window is visible, when the window gets the focus, after an action, and when the button at the foot of the
sidebar is pressed. The read of a panel's dialog is the exception: it is read once.

`src/api/contract.ts` holds the types of the [REST API contract](../../../contracts/rest-api/README.md),
generated from its bundle and committed. After a change to the contract, write it again:

```bash
gmake generate-app-ui-types
```

`gmake build-app-ui` fails when the file differs from the bundle. The generator has a package of its own in
`api-types/`, because it does not start on the TypeScript version of the page.

## Hosts

All that the page reaches outside itself is a `Host`, in `src/host/`. `src/main.tsx` and `src/panel/main.tsx` take the Tauri host
inside the Mac app's Tauri shell and the browser host everywhere else.

The Tauri host calls the shell's commands, and no others:

| Command | Arguments | Answer |
|---|---|---|
| `read_state` | | `{ mockData, appearance, openAtLogin, versions: { app, daemon }, repositories }`, the last being the choice of the current mode, or `null` for all |
| `set_mock_data` | `{ on }` | the shell loads both pages again |
| `set_appearance` | `{ appearance }` | |
| `set_open_at_login` | `{ on }` | |
| `set_repositories` | `{ names, mockData }`, `names` being `null` for all | kept for the mode `mockData` names only |
| `open_github` | `{ address }` | `true` once the browser has it, `false` on mock data, where nothing is opened. Refuses an address that does not start with `https://github.com/` |
| `connection` | | `{ address, credential }` of the daemon, or `null` when none runs |
| `update_state` | | `{ state }`: `none`, or `available`, `installing` or `failed` with a `version`; `installing` adds `percent` (or `null`), `failed` adds `reason` |
| `check_for_update` | | as `update_state`, after looking for a newer version |
| `install_update` | | at once; `update_state` tells how the install goes |
| `open_screen` | `{ route }`, which may be absent | closes the panel and shows the window, at `route` when it matches `^/[a-z-]+$` |
| `hide_panel` | | closes the panel |

The window's page may call all of these but the last two. The panel's page may call `connection`,
`read_state`, `open_github`, `open_screen` and `hide_panel` only.

Settings asks `update_state` every second while it is open, so the page needs no event permission.

A command that fails rejects with a string, which the host turns into an `Error` with that message. The
credential is never logged or stored.

Without mock data the host also calls the daemon's own route `/daemon/v1/session`, which is not of the
contract: `GET` for the state of the sign-in, `POST` to start one and `DELETE` to sign out. While the state says
that a sign-in waits for the browser, the page reads it again every second, whoever started the sign-in. An answer that refuses the account makes the page read the state
again. On mock data nobody is signed in and the route is not called. The host keeps the last mock data
switch it saw in `localStorage` (`factory.mockData`), so that the screen that says the app could not start
knows its mode.

The browser host is a stand-in for the Mac app and keeps its state in `localStorage`:
`factory.mockData` (`true` or `false`), `factory.appearance` (`system`, `light` or `dark`),
`factory.openAtLogin` (`true` or `false`, off at first), `factory.repositories.mock` and
`factory.repositories.real` (the choice of repositories in each mode, a JSON list, absent for all) and
`factory.signedIn` (`true`, which the page never writes: a browser test sets it, or a person in the console).
Both of its versions are `dev`. On mock data it names the daemon at `http://127.0.0.1:4710`, which asks for no
credential. Without mock data it has no daemon to connect to. It never has an update, and
"Check now" says that updates work only in the Mac app.

The sidebar's top strip, the bar over the sign-in screen and the screen that says the app could not start
carry `data-tauri-drag-region`, so they move the Mac window.

## Browser tests and pictures

The suite in `e2e/` runs on Chromium and on WebKit, the engine of a Mac window. It serves its own
build on `127.0.0.1:4173`, beside the mock daemon on `127.0.0.1:4710`, and both ports have to be free.
`gmake test-app-ui-browser` builds the daemon first, with `gmake build-app-ui-daemon`, into `.daemon/`. The
suite answers in the daemon's place where the mock data has no case: a refused action, and an expired or
missing GitHub connection. Its tests run beside one another against that one daemon, so a test that changes
the mock data starts a daemon of its own, with `ownDaemon` of `e2e/daemon.ts`. Install the two browsers
once, in this folder:

```bash
pnpm exec playwright install --with-deps chromium webkit
```

`PLAYWRIGHT_CHROMIUM_PATH` names a Chromium that is already installed, whatever its version, and
`--project=chromium` leaves WebKit out. A cloud session has its Chromium at
`/opt/pw-browsers/chromium`:

```bash
PLAYWRIGHT_CHROMIUM_PATH=/opt/pw-browsers/chromium gmake test-app-ui-browser PLAYWRIGHT_FLAGS=--project=chromium
```

CI takes both browsers from Playwright's image, which has no Go, so the job builds the daemon before it
starts the image.
[`ci-test.yml`](../../../.github/workflows/ci-test.yml) picks the image of the `@playwright/test`
version in `package.json`, so a bump of the package needs no separate bump of the image.
The image is named by a tag, which can be repointed, so CI trusts it with the suite's result and
nothing else: it has no network or credentials, and writes nothing of the checkout but `pictures/`.

Each run writes pictures to `pictures/`, one per screen, appearance and engine, such as
`settings-dark-chromium.png`, with twice the pixels of its points: 1360 by 900 for the window and 440 by 640
for the panel, whose pictures are `panel-needs-you`, `panel-production` and
`panel-activity`. CI keeps them as the artifact `app-ui-pictures`. Nothing compares them by itself, because
fonts draw differently between machines: open each beside its mockup from the `mockups` branch.

| Pictures | Mockup | What to compare |
|---|---|---|
| `sign-in-light` | [`sign-in.png`](https://github.com/pedromvgomes/agentic-toolkit-factory/blob/3e66df86c086d5f2b37912e3ee067994e36daac6/61-repositories/sign-in.png?raw=true) | the screen |
| `settings-light` | [`settings.png`](https://github.com/pedromvgomes/agentic-toolkit-factory/blob/3e66df86c086d5f2b37912e3ee067994e36daac6/61-repositories/settings.png?raw=true) | the section "This app", "Light or dark", and GitHub under "Accounts" |
| `repositories-light` | [`repositories.png`](https://github.com/pedromvgomes/agentic-toolkit-factory/blob/3e66df86c086d5f2b37912e3ee067994e36daac6/61-repositories/repositories.png?raw=true) | the screen, and the counts in the sidebar |
| `choose-repositories-light` | [`choose.png`](https://github.com/pedromvgomes/agentic-toolkit-factory/blob/3e66df86c086d5f2b37912e3ee067994e36daac6/61-repositories/choose.png?raw=true) | the sidebar and its menu |
| `floor-light`, `mock-data-panel-light` | [`mock-data.png`](https://github.com/pedromvgomes/agentic-toolkit-factory/blob/3e66df86c086d5f2b37912e3ee067994e36daac6/61-repositories/mock-data.png?raw=true) | the sidebar, its foot and the "Mock data" label |
| `floor-light` | [`floor.png`](https://github.com/pedromvgomes/agentic-toolkit-factory/blob/813a08b700cf42489c445072e36f48d7e6dc72c1/62-floor/floor.png?raw=true) | the screen |
| `floor-dark` | [`floor-dark.png`](https://github.com/pedromvgomes/agentic-toolkit-factory/blob/813a08b700cf42489c445072e36f48d7e6dc72c1/62-floor/floor-dark.png?raw=true) | the screen and the colours |
| `floor-narrowed-light` | [`floor-narrowed.png`](https://github.com/pedromvgomes/agentic-toolkit-factory/blob/813a08b700cf42489c445072e36f48d7e6dc72c1/62-floor/floor-narrowed.png?raw=true) | the screen, and the sidebar narrowed to one repository |
| `floor-nothing-waiting-light` | [`floor-nothing-waiting.png`](https://github.com/pedromvgomes/agentic-toolkit-factory/blob/813a08b700cf42489c445072e36f48d7e6dc72c1/62-floor/floor-nothing-waiting.png?raw=true) | the screen; the mock data's figures are not the mockup's |
| `floor-offline-light` | [`floor-offline.png`](https://github.com/pedromvgomes/agentic-toolkit-factory/blob/813a08b700cf42489c445072e36f48d7e6dc72c1/62-floor/floor-offline.png?raw=true) | the screen and the sidebar's foot |
| `panel-needs-you-light` | [`center-needs-you.png`](https://github.com/pedromvgomes/agentic-toolkit-factory/blob/217d3959a771edfa86cb32f196db5ef2ff98093f/66-notifications/center-needs-you.png?raw=true) | the panel on "Needs you" |
| `panel-production-light` | [`center-production.png`](https://github.com/pedromvgomes/agentic-toolkit-factory/blob/217d3959a771edfa86cb32f196db5ef2ff98093f/66-notifications/center-production.png?raw=true) | the panel on "Production" |
| `panel-activity-light` | [`center-activity.png`](https://github.com/pedromvgomes/agentic-toolkit-factory/blob/217d3959a771edfa86cb32f196db5ef2ff98093f/66-notifications/center-activity.png?raw=true) | the panel on "Activity" |

No mockup shows the dialogs of Repositories (`add-repository`, `change-repository`), an expired or missing connection (`settings-expired`,
`settings-not-connected`) or the window on the real Factory, which cannot be reached (`floor-signed-in`).

No mockup shows the narrowed, nothing-waiting or offline floor, the sign-in screen, Settings, Repositories or
the panel in dark: they follow the colours of `source/brand/palette.json`.
