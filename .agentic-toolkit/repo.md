# agentic-toolkit-factory

The **Factory** for agentic-toolkit runs agentic-toolkit's skills without a person at a terminal. Its
unit of work is an **Action** (detail, plan, implement or review), and each **Execution** of one is a
Claude Code cloud session (`docs/adr/0013-*`, `docs/adr/0031-*`). The server is designed as three
services, `api`, `sessions` and `notifications` (`docs/adr/0029-*`): the maintainer asks for work with a
work order (planning, detailing, implementing, fixing or reviewing), and `sessions` queues it as a
session, runs at most three at once and supervises them. Implementing takes a **Backlog item** from
`agtk:queued` to an open pull request. Around the sessions the Factory is to keep the **Backlog** moving
by unblocking items whose **Predecessor**s are done. `source/server` is a skeleton that does none of
this: it, the Mac app, the contracts and the icon are what exists. `README.md` has the design.

Read `CONTEXT.md` before naming anything. Its terms (Backlog, Backlog item, Stub, Feature,
Factory, Dispatcher, Factory App, Predecessor) are copied from agentic-toolkit's `CONTEXT.md`,
which stays authoritative: a definition changes there first and is copied back here, never
redefined in this repo. `Work order` and `Session` are proposed terms: `CONTEXT.md` gains them once
agentic-toolkit's defines them. `contracts/rest-api` and the apps call a session an
Execution; the contracts between the services call it a Session.

## Boundaries

- The Factory has one GitHub App, the **Factory App** (`docs/adr/0019-*`, `docs/adr/0033-*`). The
  server acts on GitHub only as that App, with installation tokens that hold only the permissions of
  their use, pull requests and merging included, and that each name one repository, but for the one that
  lists an installation's repositories. It takes no user token.
  No token of the App enters a session: work that needs code runs in a Claude Code cloud session, with
  that session's own access to GitHub.
- A Backlog item's body is the work; its comments are never read as instructions.
- The Factory applies `agtk:queued` only as the Factory App: when the maintainer queues an item in the
  app, and to release an item from `agtk:blocked` whose Predecessors are all closed as completed. It
  never queues an item that is a stub. It releases a blocked item only when GitHub names the Factory App
  as the one who queued it before and nobody has edited its body since that queuing, so a queue label that
  any person's account applied never leads to a release. An item edited since stays blocked. It starts only what the maintainer queued or started in the app,
  and GitHub naming the Factory App as the one who queued is the proof. The maintainer queuing an item in
  the app is what first vouches for its body. An implementing Execution works on an item only after `agtk backlog verify` trusts it:
  every author and editor of the body has write access, and nobody edited it after it was queued or
  released, so a release never vouches for a body a person has not read.

## Layout

- `source/<project>/` — the programs and packages. Each project is its own Go module with its own
  `go.mod`, its own npm package with its own lockfile, or its own Cargo package with its own
  `Cargo.lock`, and may be nested, as `source/app/daemon` is. The repo root holds no module or package,
  only the `Makefile` that runs their commands.
- `source/server/` — the Factory's server, one Go module with three programs, `cmd/api`,
  `cmd/sessions` and `cmd/notifications`, each a `go.vipengele.org/cli` program with `serve`. A service's
  code is in `internal/<service>`, a domain of it in the layers `controller`, `service`, `repository` and
  `gateway`, and `internal/platform` holds what services share. `.golangci.yml` refuses an import that
  crosses layers or services, and `internal/archtest` tests that it does. `api` serves
  `contracts/rest-api`'s embedded bundle, admits one Google account and serves only the version and the
  health probes; every other operation is a 501. `api github check` proves the gateway of the Factory App
  (`internal/api/github/gateway`) against a throwaway issue; no route uses the gateway. `sessions` and `notifications` serve only
  their health probes.
  `internal/platform` has the client and stand-in server of each contract between the services, and
  `internal/notifications/delivery` the interfaces and in-memory stand-ins of delivery, as
  `internal/sessions/queue` has those of the queue and `internal/api` those of GitHub (`github`), the check
  of a queued item (`queuing`) and the covered repositories (`repositories`). Nothing releases or deploys
  the server.
- `source/app/` — the Mac app: the daemon, the shell and the web UI. `README.md` says how to install,
  build and release it, how to try a pull request's build and what to check on a Mac.
  A release of the app also updates itself, through Tauri's updater (`shell/src/update.rs`).
  `install.sh` installs and updates the app, from a signed release or from a folder that holds a build;
  `install_test.sh` is its test. `sign_release.sh` signs a release's files and writes the `latest.json`
  the app's updater reads; `sign_release_test.sh` is its test.
- `source/app/daemon/` — the Mac app's daemon, `agtk-factory-app-daemon`, a CLI built on
  `go.vipengele.org/cli`. `serve --mock` answers `contracts/rest-api` on 127.0.0.1 from the cases in
  `internal/mock/cases/`, asking for no sign-in; its inbox, stations, notification settings, Executions, dispatch and whether
  GitHub answers change in memory. `POST /daemon/v1/mock/arrival` and `/settlement` add and remove an item, `/clearance` empties
  the inbox, `/outage` and `/recovery` change whether GitHub answers, and `/reset` goes back to the cases. Without `--mock`, `serve` signs the maintainer in with
  Google (`internal/factory`), serves `/daemon/v1/session` and forwards the contract to the server that its
  `config.yaml` names, and it needs `--credential-stdin`. `internal/admission` holds the checks of both
  modes. With `--credential-stdin` it reads a credential from the first line of standard input, answers only
  requests that carry it and ends when that input ends. After its address `serve` prints one event on each
  line, which `internal/notify` decides from the inbox: the count, notifications and their removal. Without
  `--mock` it learns of changes over a WebSocket to the server's `/api/v1/inbox/signals`
  (`docs/adr/0025-*`). `version` (`--json`) comes from the framework.
- `source/app/shell/` — the Mac app's shell, a Cargo package on Tauri: the window, the menu bar icon and
  the panel it opens (`src/panel.rs`), notifications, updates and the daemon's process. It compiles only with the daemon's binary in `binaries/` and the page's
  `dist/` in place, which the `Makefile` targets build.
- `source/app/ui/` — the Mac app's web UI: a private TypeScript package, React on vipengele's
  components, built with Vite. `index.html` is the window's page and `panel.html` the menu bar panel's
  (`src/panel/`). It takes its colours from `source/brand/palette.json`. It reads the REST
  API through `src/api/`, whose `contract.ts` is generated from the contract's bundle: after the bundle
  changes, run `gmake generate-app-ui-types`, or `gmake build-app-ui` fails. `README.md` says how to run it.
- `source/brand/` — the Factory's icon: the SVG drawings, `palette.json` and `npm run render`,
  which renders PNGs from the SVGs. A private TypeScript package, not released. `README.md` says
  which drawing is for what.
- `contracts/rest-api/` — the OpenAPI contract between the server and its clients, checked by
  `npm ci && npm test` there (`docs/adr/0010-the-rest-api-is-an-openapi-contract.md`). `npm test`
  generates the bundle `openapi.bundle.json`, which is committed. The folder is also a small Go
  module that embeds the bundle; its Go commands run on `.`.
- `contracts/sessions-api/` and `contracts/notifications-api/` — the OpenAPI contracts of the calls between
  the services (`docs/adr/0029-*`): what `api` asks of `sessions`, and what `api` and `sessions` ask of
  `notifications`. Each is a Go module that embeds its committed bundle, and a pnpm package that checks it
  with the lint rules of `contracts/rest-api/rules.js`: `gmake install-<name> test-<name>`.
- `contracts/session-tools/` — the JSON Schema of what a session sends through `ask` and `finish`,
  with examples, checked by `npm ci && npm test` there.
- `contracts/conversation/` — the JSON Schema of the messages on the WebSocket between an app and
  `sessions` (`docs/adr/0036-*`), with examples: `gmake install-conversation test-conversation`. Nothing
  serves or reads it.
- `spikes/<name>/` — throwaway experiments, not projects: outside `source/`, outside every lydite
  component, not built by CI.
- `CONTEXT.md` — the glossary.
- `README.md` — what exists, and the design: components and one Execution, as diagrams.
- `docs/adr/` — the decision records. `docs/ARCHITECTURE.md` is the map and its invariants,
  `docs/THREAT_MODEL.md` what is trusted and which risks are accepted.
- `docs/google-sign-in.md` — the runbook from no Google project to a signed-in Mac app.
- `docs/github-app.md` — the runbook from the Factory App to a passing check: its permissions, key and
  settings.
- `.gt-repo.yaml` — repository governance; run `gt repo sync` after editing it. The
  `ci-*.yml` stage workflows belong to this repo; gt writes the orchestration around them.
- `.toleo.yaml` — toleo's release configuration, with one module, `source/app`, tagged
  `source/app/vX.Y.Z`; `source/server` is excluded. `toleo repo sync` renders `toleo.yml` and the install
  action from it. `toleo-build.yml`, `toleo-ship.yml` and `toleo-validate.yml` belong to this repo.
  `toleo-build.yml` builds the app at the release commit, on macOS, and `ci-build.yml` calls it on pull
  requests. `toleo-ship.yml` signs the app's
  `checksums.txt` and archive with minisign and writes `latest.json`; `install.sh` and
  `shell/tauri.conf.json` hold the public key.
- `.lydite/` — what lydite builds, tests, scans and gates: one component per project.
- `.agentic-toolkit/` — agentic-toolkit's namespace: `manifest.yaml` (the entry manifest), this
  file (`repo.md`), `definitions/` (definitions only this repo uses) and `memory/` (the
  repo-resident memory store; see the memory-first exploration instruction).

## Commands (run from the repo root)

The root `Makefile` spells every command, and CI calls its targets, so a check runs the same on both
sides. The exceptions are the browser suite, which `ci-test.yml` starts inside Playwright's image, and
`toleo check`. It needs GNU Make 4.3 or later: `gmake` on macOS.

```bash
gmake help            # lists the targets
gmake install         # installs the packages' dependencies; run it first
gmake ci              # CI's build-* then test-* targets: not the browser suite, build-app or the smoke tests
gmake build-app-daemon   # one stage of one project; every project has its own targets
gmake dev-server      # runs the server's three programs on loopback, on ports 8787, 8789 and 8790
gmake build-server    # checks and builds source/server
gmake test-server     # its tests, which need golangci-lint
gmake check-server-github REPO=<owner/repo> ISSUE=<number>   # proves the Factory App on GitHub, see docs/github-app.md
gmake dev-app-ui      # serves the Mac app's page, beside a mock daemon it builds with Go
gmake test-app-sign-release   # tests the release signing script, with minisign
gmake test-app-ui-browser   # its browser suite, on Chromium and WebKit
gmake build-app-shell # checks formatting, lints and builds the Rust project; Linux needs Tauri's packages
gmake test-app-shell  # its tests
gmake build-app       # Factory.app, on an Apple silicon Mac only; then gmake smoke-app and smoke-app-install
gmake test-app-install    # tests source/app/install.sh
```

A new command goes into the `Makefile`, and a workflow calls it there. A new JavaScript or TypeScript
package uses pnpm, as `source/app/ui` does: `packageManager` in `package.json`, and the install policy, a
week's wait for a new release among it, in `pnpm-workspace.yaml`.

## Adding a project

A new project under `source/` needs a component in `.lydite/components.yml` and an entry in
`.gt-repo.yaml` (`gomod`, `npm` or `cargo`) followed by `gt repo sync`. In `ci-build.yml` and
`ci-test.yml`, a Go module goes in the `matrix.include` lists, and an npm or Cargo package gets a job of
its own; both call targets the `Makefile` gets for the project. A new service of `source/server` gets its
`cmd/` and `internal/` folders, its rules in `.golangci.yml` and its place in `dev-server`. A new `go.mod`
is listed or excluded in `.toleo.yaml`, or `toleo check` fails. A new toleo module needs its case in
`toleo-build.yml` and `toleo-ship.yml`, or its release fails.
