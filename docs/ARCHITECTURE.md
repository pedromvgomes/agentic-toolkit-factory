# Architecture

Read this before changing a module boundary, a dependency between modules or a component. The terms
are in [CONTEXT.md](../CONTEXT.md), the decisions in [`docs/adr/`](adr/), and what is trusted in the
[threat model](THREAT_MODEL.md).

## Overview

The Factory is meant to run agentic-toolkit's work without a person starting it. The repository holds
independent projects: the server, the Mac app's daemon, web UI, shell, install script and release
signing script, the API contract, the schemas of a session's tools and of the conversation's messages, and the icon. They meet in files, not in
imports, but for the daemon and the server, which import the Go packages that embed the contracts, and the web
UI, which imports the palette and a drawing of the icon and holds types generated from the contract. The
server in `source/server` is a skeleton of three Go programs, the three services of
[the server as designed](#the-server-as-designed), that does none of the Factory's work: what they are
designed to do is not built. The web UI
reads its data and sends its actions through the daemon, which answers from mock data, or signs the
maintainer in with Google and forwards to the server.

The design on Cloudflare containers in ADRs 0002, 0003, 0006, 0008, 0009, 0010 (the image) and 0014 is
dropped: nothing of it is built or planned.

## Code map

| Path | Purpose | Depends on |
|---|---|---|
| `source/server` | The server, one Go module. `cmd/api`, `cmd/sessions` and `cmd/notifications` are its programs, each with a `serve` command. `.golangci.yml` holds its import rules, and `internal/archtest` tests them | the packages below |
| `source/server/internal/api` | The `api` service. `server.go` builds the server of the whole contract, where an operation no controller serves is a 501, `auth.go` admits one Google account, and `version/controller` serves the version. `github/gateway` reaches GitHub as the Factory App, which `github.go` builds from its settings and `github_check.go` proves against an issue, for the `github check` command of `cmd/api`; no route uses it. `queuing/gateway` and `repositories/repository` hold the interfaces of what checks a queued item and what keeps the covered repositories. Each of the three has an in-memory stand-in, which no program uses | `internal/platform/contractclient`; `contracts/rest-api`, through a `replace` in `go.mod`; `github.com/coreos/go-oidc/v3`; `go.vipengele.org/cli`, `commons`, `config`, `github`, `httpserver` and `httpserver/openapi`; GitHub |
| `source/server/internal/sessions` | The `sessions` service, which [the design](#the-server-as-designed) has queue and run sessions. It answers its health probes only. `queue/repository`, `queue/gateway` and `queue/service` hold the interfaces of what keeps sessions, what launches their runs and what starts and cancels them, each with an in-memory stand-in, which no program uses | `internal/platform/closed`, `internal/platform/sessionsapi`, `internal/platform/notificationsapi`, `internal/platform/contractclient` |
| `source/server/internal/notifications` | The `notifications` service. It answers its health probes only. `delivery/repository` and `delivery/gateway` hold the interfaces of what keeps notifications and what pushes them to phones, each with an in-memory stand-in, which no program uses | `internal/platform/closed`, `internal/platform/notificationsapi` |
| `source/server/internal/platform` | What services share: `serve`, the `serve` command, its listening and its logger, `closed`, the server of a service with no operation, and `sessionsapi` and `notificationsapi`, the client and the in-memory stand-in server of each contract between the services, over `contractclient` | no service; `contracts/sessions-api` and `contracts/notifications-api`, through a `replace` in `go.mod`; `go.vipengele.org/cli`, `commons`, `config` and `httpserver` |
| `source/app/daemon` | `agtk-factory-app-daemon`, a CLI. `internal/command/serve` is the `serve` command and reads `config.yaml`, `internal/admission` the checks a request passes in both modes, `internal/mock` the server that answers the contract from the cases in `internal/mock/cases/`, one file for each domain of the contract, keeps the inbox, the stations, the notification settings, what the maintainer did to the Executions and to dispatch, and whether GitHub answers in memory and signals their changes, `internal/factory` the server that forwards the contract to the Factory's server, signs in with Google, serves `/daemon/v1/session` and holds the signal connection, and `internal/notify` what decides which inbox items notify and writes the events | `contracts/rest-api`, through a `replace` in its `go.mod`; `go.vipengele.org/cli`, `config`, `oauth`, `httpclient`, `keychain` and `httpserver`, whose `openapi` module chooses the mock case and refuses what the contract does not define; `github.com/coder/websocket`; Google, the Factory's server, and `/usr/bin/osascript` and `/usr/bin/security` of macOS |
| `source/app/ui` | The Mac app's web UI, a private npm package: a page that `vite` serves in development and builds into `dist/`. `src/api/` has the client, the types and the queries that every screen reads through, `src/host/` what the page reaches outside itself, `src/window/` the sidebar and `src/screens/` the screens. `panel.html` is a second page, the menu bar panel's notification center, in `src/panel/` | `source/brand`, whose `palette.json` and `svg/app-icon.svg` it imports; the bundle of `contracts/rest-api`, from which `src/api/contract.ts` is generated; the daemon's `/daemon/v1/session`, which the Tauri host calls; the daemon's binary, beside the page in development and in the browser suite; TanStack Query; vipengele's TypeScript client; React and vipengele's React packages |
| `source/app/shell` | The Mac app, a Tauri program in Rust. `main.rs` has the window, the menu bar icon and the pages' commands, `panel.rs` opens, places and closes the menu bar's panel, which `panel/macos.rs` makes an `NSPanel` ([ADR 0026](adr/0026-the-menu-bars-center-is-a-non-activating-panel.md)), `update.rs` looks for a newer release and installs it with Tauri's updater, `daemon.rs` runs the daemon's process, `notifications.rs` shows the count beside the menu bar icon and, on macOS, the notifications, `settings.rs` keeps what the app remembers, `github.rs` opens GitHub in the browser, `only_copy.rs` keeps the app to one copy per user, `capabilities/` and `tauri.conf.json` say what each page may do | The daemon's binary and the page's `dist/`, which the `Makefile` builds into the bundle; PNGs in `icons/` drawn from `source/brand`; Tauri and `tauri-plugin-updater`; on macOS, the `objc2` crates for its notification center and the panel; GitHub's releases, with what `toleo-ship.yml` adds to them |
| `source/app/install.sh` | Installs and updates the Mac app in `~/Applications`, or in the folder `FACTORY_APP_FOLDER` names, from a release or from a folder that holds a build. `install_test.sh` beside it is its test | the two files `build-app` writes, the archive and `checksums.txt`; for a release, also the signature `toleo-ship.yml` makes and minisign, which it downloads; GitHub's releases; what macOS ships |
| `source/app/sign_release.sh` | Signs one release's `checksums.txt` and archive and writes its `latest.json`. `sign_release_test.sh` beside it is its test | minisign and `jq`; the public keys in `install.sh` and `shell/tauri.conf.json` |
| `contracts/rest-api` | The OpenAPI contract between the Factory's server and its clients. `openapi.yaml` lists every path, `domains/` has one file for each domain, `common.yaml` holds the shared parts, `rules.js` the repository's own lint rules. `openapi.bundle.json` is the whole contract in one file, which the Go package beside it embeds | nothing in the repository |
| `contracts/sessions-api`, `contracts/notifications-api` | The OpenAPI contracts of the calls between the services. Each is a Go module that embeds its bundle, `openapi.bundle.json` | the lint rules of `contracts/rest-api/rules.js` |
| `contracts/session-tools` | The JSON Schemas of what a session hands to the Factory through its `ask` and `finish` tools, with examples that `schemas.test.js` holds to them | nothing in the repository |
| `contracts/conversation` | The JSON Schemas of the messages on the WebSocket between an app and `sessions`, with examples that `schemas.test.js` holds to them. Its README has the rules of the connection. Nothing serves or reads them | nothing in the repository |
| `source/brand` | The icon's SVGs, `palette.json` and the command that draws PNGs from them | nothing in the repository |
| `spikes/` | Throwaway experiments with their results. No component, not built by CI | nothing in the repository |

## The server as designed

None of this is built, but for what the code map lists
([ADR 0029](adr/0029-the-server-is-three-services.md)). The server is three services, each a program of
the Go module with a PostgreSQL database of its own, running as containers on k3s
([ADR 0030](adr/0030-the-services-run-as-containers-on-k3s.md)).

| Service | Does | Stores | Reached from outside by |
|---|---|---|---|
| `api` | Reads and writes GitHub, takes its webhooks, decides what may run | The covered repositories and their settings | The apps, GitHub's webhooks |
| `sessions` | The queue, how many run at once, starting and stopping cloud sessions, the conversation, results | Everything about a session | The apps, the sessions' hooks, the MCP connector |
| `notifications` | Delivers the change signal and the push | Phones, notification kinds, quiet hours, what was sent | The apps |

- **Calls go one way.** `api` calls `sessions`. `api` and `sessions` call `notifications`, which calls
  neither. There is no event broker, and the services share no database.
- `sessions` knows nothing about GitHub and holds no key for it. `notifications` knows nothing about
  GitHub or sessions.
- A call from `api` to `sessions` is part of the request that causes it. A publish to `notifications`
  never fails that request ([ADR 0035](adr/0035-the-apps-hold-two-websockets-and-notifications-delivers.md)).
- The apps hold the conversation over `GET /factory/v1/sessions/conversation`, one WebSocket per app
  for every session, with the messages of `contracts/conversation/`
  ([ADR 0036](adr/0036-one-connection-per-app-carries-every-sessions-conversation.md)).
- The calls between services are two OpenAPI contracts, `contracts/sessions-api/` and
  `contracts/notifications-api/`. Each client takes its `http.Client` from its
  caller.
- The apps use one host, and every path starts `/factory/v1`. The cluster's ingress, configured in
  `vipengele/infra`, sends each request to its service. `contracts/rest-api` has its paths under
  `/api/v1/`, and the Mac app's daemon calls them there.
- **`sessions` listens on two addresses.** The public one, which the ingress routes to, needs the Google
  sign-in on each REST route and serves no `PUT` or `DELETE` of a session. The internal one is never
  routed by the ingress, the mesh lets only `api` reach it, and it serves `contracts/sessions-api/`
  with no credential.
- The internal routes, those of `notifications` included, rely on the mesh to refuse other callers
  ([threat model](THREAT_MODEL.md#accepted-risks)).
- A run is a session and a request for one is a work order, which `api` checks and does not store.
  `Session` and `Work order` are proposed terms, which agentic-toolkit's `CONTEXT.md` defines before
  this repository copies them; the contract and the apps say Execution.

## Invariants

The code:

- **Invariant:** nothing builds at the repository root; each project under `source/` has its own
  module or package and a component in `.lydite/components.yml` (`.agentic-toolkit/repo.md`).
- **Invariant:** the daemon adds no `version` command of its own, because the framework owns it
  and a second one makes the command tree invalid (`source/app/daemon/main.go`).
- **Invariant:** an SVG is the source of every PNG of the icon, and no PNG is edited by hand
  (`source/brand/test/render.test.ts`).

The server, held by `depguard` (`source/server/.golangci.yml`), which `source/server/internal/archtest`
tests, where a rule is about imports:

- **Invariant:** a domain lives in `internal/<service>/<domain>/` as packages of its layers: a controller
  calls only services, nothing below imports a controller, a repository and a gateway import neither a
  service nor each other, and another domain is reached only through its service
  ([ADR 0011](adr/0011-the-worker-is-layered-and-reusable-code-comes-from-vipengele.md),
  [ADR 0028](adr/0028-the-server-is-go.md)).
- **Invariant:** no service imports another's packages, so a binary links only its own service.
- **Invariant:** only the maintainer starts a deploy (ADR 0028).

The Mac app:

- **Invariant:** the daemon makes the sign-in and every call to the Factory's server; the page and the
  shell never hold the Google token ([ADR 0016](adr/0016-the-mac-apps-daemon-owns-the-sign-in.md)).
- **Invariant:** the daemon decides what notifies; the shell only shows what the daemon's events say
  (`source/app/daemon/internal/notify`, `source/app/shell/src/notifications.rs`).
- **Invariant:** the daemon runs as the app's child and ends when its standard input closes; nothing
  else, such as launchd, keeps it running
  ([ADR 0018](adr/0018-the-tray-app-starts-the-daemon-and-hands-it-a-credential.md)).
- **Invariant:** the page calls the daemon itself; the shell forwards no request (ADR 0018).
- **Invariant:** a daemon that the app starts answers only requests that carry the credential of that
  start (ADR 0018).
- **Invariant:** a release of the app carries `factory-app_darwin_arm64.tar.gz`, `checksums.txt`,
  `checksums.txt.minisig`, `factory-app_darwin_arm64.tar.gz.minisig` and `latest.json` under these
  names, because the script on `main` and apps already installed read releases of other ages
  (`Makefile`, `.github/workflows/toleo-ship.yml`, `source/app/install.sh`,
  `source/app/shell/src/update.rs`).
- **Invariant:** the script installs a release only when the release key signed its `checksums.txt` for
  that version (`source/app/install.sh`, [threat model](THREAT_MODEL.md#the-mac-app)).
- **Invariant:** the app installs a release only when the release key signed its archive for that
  version, and `install.sh` and the app hold the same public key, which a test checks
  (`source/app/shell/tauri.conf.json`, `source/app/shell/src/update.rs`).
- **Invariant:** the daemon ends before the app is replaced, and the new app starts through
  `daemon::spawn` after the one-copy lock is released, never through Tauri's restart
  (`source/app/shell/src/update.rs`).

The contract, held by `npm test` in `contracts/rest-api` where a rule can be checked:

- **Invariant:** the contract depends on no implementation language and on no side that uses it, so
  a schema `pattern` stays in the subset of regular expressions that every side's engine compiles,
  without lookahead or lookbehind (`rules.js`,
  [ADR 0010](adr/0010-the-rest-api-is-an-openapi-contract.md)).
- **Invariant:** a route names a resource, never a screen, and a thing has one resource; state is a
  field or a filter of it ([ADR 0015](adr/0015-the-rest-api-is-shaped-by-resources.md)). The inbox and
  the summary are the two answers that span resources.
- **Invariant:** the server states a queued Execution's place and what holds it; no client works them out
  ([ADR 0027](adr/0027-the-server-states-why-a-queued-execution-waits.md)).
- **Invariant:** a signal says only that something changed; a client takes nothing from it and reads again
  ([ADR 0025](adr/0025-the-server-signals-the-apps-over-a-websocket.md)).
- **Invariant:** every path of `contracts/rest-api` starts with `/api/v<N>/` (ADR 0010), and every path of
  `contracts/sessions-api` and `contracts/notifications-api` with `/factory/v1`
  ([ADR 0029](adr/0029-the-server-is-three-services.md)). Once something implements the contract, removing
  or changing a response field needs the next version (ADR 0010).
- **Invariant:** every object schema refuses properties it does not define, and every answer and error
  code has an example (`rules.js`).
- **Invariant:** every string and array a caller sends in a parameter or a JSON body has a bound, unless it
  is an `enum` or a `const` (`contract/requests-are-bounded` in `rules.js`).

The web UI:

- **Invariant:** no screen calls `fetch`. It reads and acts on the Factory through the hooks in
  `source/app/ui/src/api/queries.ts`.

## Boundaries

- **The server** is reached over HTTP. `gmake dev-server` builds its three programs and runs them on
  `127.0.0.1` and `[::1]`, `api` on port 8787, `sessions` on 8789 and `notifications` on 8790, with
  `source/server/.dev.vars` given to `api`. `APP_LISTEN` names other addresses. The other services the
  server calls are Google, whose signing keys `api` fetches, and GitHub, which only `github check` calls,
  as the Factory App ([runbook](github-app.md)). Nothing deploys it: it is to run on k3s
  ([ADR 0030](adr/0030-the-services-run-as-containers-on-k3s.md)), how it is deployed is
  [#225](https://github.com/pedromvgomes/agentic-toolkit-factory/issues/225)'s to settle. Executions are
  to be supervised as Claude Code cloud sessions
  ([ADR 0031](adr/0031-sessions-are-claude-code-cloud-sessions.md)). See the
  [threat model](THREAT_MODEL.md#entry-points-of-the-api).
- **The Mac app** is a page, a shell and a daemon, with a second page in the menu bar's panel. A page reaches the shell through the Tauri host in
  `source/app/ui/src/host/`, whose commands read and set the app's state, give the daemon's address
  and credential, open an address on `https://github.com/` in the maintainer's browser, and, from the panel,
  open the window at a screen and close the panel. The shell
  starts `serve --credential-stdin`, with `--mock` while mock data is on, writes the credential to its
  standard input and reads the address from its first output line. Each further line is an event, one JSON
  object: the count of what waits, a notification, a summary or a removal
  (`source/app/daemon/internal/notify`). The page calls the daemon over HTTP on
  `127.0.0.1`, the contract's routes and the daemon's own `/daemon/v1/session`. Without `--mock` the daemon
  reads `config.yaml` once at its start, signs in with Google through the browser, keeps the refresh token
  in the Keychain and forwards the contract to the server that `server.url` names
  ([runbook](google-sign-in.md)). While signed in, it holds a WebSocket to that server's
  `/api/v1/inbox/signals` and reads the inbox at each message
  ([ADR 0025](adr/0025-the-server-signals-the-apps-over-a-websocket.md)). On mock data the mock's changes
  signal it instead, and the page changes the mock's data through `/daemon/v1/mock/`. In a browser, the browser host stands in and names a daemon on `127.0.0.1:4710` that asks
  for no credential, which `gmake dev-app-ui` and the browser suite start with `serve --mock`. The host
  keeps the choice of repositories, apart for mock data and for the real Factory. The shell keeps
  `settings.json` in the app's configuration folder and registers the login item with macOS.
  A release build also connects to GitHub, without a token, to look for a newer version and to download
  it. See the [threat model](THREAT_MODEL.md).
- **GitHub Actions** builds and tests the projects and releases the Mac app. `ci-*.yml` and the
  `toleo-build`, `toleo-ship` and `toleo-validate` workflows belong to this repository; `gt` renders the rest from
  `.gt-repo.yaml` and `toleo` from `.toleo.yaml`.
- **GitHub Releases** carries, tagged `source/app/vX.Y.Z`, the Mac app's archive, checksums, their
  signature, the archive's signature and `latest.json`. `toleo` releases `source/app` alone, which
  `toleo-build.yml` builds. `toleo-ship.yml` signs the app's checksums and archive and writes
  `latest.json`. A release is the merge of the pull request `toleo` opens; nobody pushes a tag, and no tag triggers a release.
- **The maintainer's Mac** runs `install.sh` from `main`, for the first install. It reads the releases from GitHub's API
  without signing in, downloads the highest `source/app/vX.Y.Z`, checks its signature and replaces the app
  ([ADR 0017](adr/0017-the-mac-app-is-a-tauri-shell-installed-by-script.md)). Nothing schedules it. The
  installed app looks for a newer release when it starts and every six hours, and installs it when the
  maintainer clicks ([ADR 0020](adr/0020-the-mac-app-updates-itself-with-tauris-updater.md)).
- **agentic-toolkit** owns the vocabulary and the skills. A shared term changes in its `CONTEXT.md`
  first and is copied here.

## Cross-cutting concerns

- **Commands:** the root `Makefile` is the one place a build or test command is spelled. The CI stages set
  up the tools and call its targets, but for the browser suite of `source/app/ui`, which `ci-test.yml`
  starts inside Playwright's image, and `toleo check`.
- **Checks:** `.lydite/` declares what is scanned, tested and gated. The Go package of
  each OpenAPI contract is a component, and `contracts/session-tools` and `contracts/conversation` are not. The `test` script of each
  contract's package is what checks the contract or the schemas.
- **The server's settings and logs:** settings are environment variables under `APP_`. Every program logs
  through `serve.NewLogger`, which redacts the query of a request.
- **Reading data:** TanStack Query decides when the web UI reads and keeps the answers, over the one client in
  `source/app/ui/src/api/`. `refusal.tsx` there has the words for a refused read or action.
- **The release build** runs on every pull request that CI builds: `ci-build.yml` calls `toleo-build.yml`
  for the app at version `v0.0.0`. It runs on a macOS runner and checks that the app starts, ends its
  daemon and installs over itself. `toleo check` runs there too, so every `go.mod` is listed or
  excluded in `.toleo.yaml`.
- **The app's version**, and its daemon's, is `APP_VERSION` of the build: the release's version, and
  `0.0.0-dev` when not given.
- **Generated files:** `.github/dependabot.yml`, `toleo.yml` and the `gt` workflows are rendered, and
  `npm test` in `contracts/rest-api` writes `openapi.bundle.json` from `openapi.yaml`.
  `gmake generate-app-ui-types` writes the web UI's `src/api/contract.ts` from that bundle, and
  `gmake build-app-ui` fails when it differs. The change goes in their source.

## What this is not

- Not a second orchestrator over agentic-toolkit's skills
  ([ADR 0013](adr/0013-the-first-version-runs-skills-not-workflow-definitions.md)).
- Not the home of agent definitions, which are agentic-toolkit's.
