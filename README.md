# agentic-toolkit-factory

The **Factory** runs [agentic-toolkit](https://github.com/pedromvgomes/agentic-toolkit)'s work without
a person at a terminal. The maintainer asks for work with a **work order**: planning, detailing,
implementing, fixing or reviewing. A server runs it as a **session**, a Claude Code cloud session on
the maintainer's subscription in which an agentic-toolkit skill works, and the maintainer answers its
questions in an app.

It serves one person: the maintainer, with their own repositories and their own subscription.

The vocabulary is in [CONTEXT.md](CONTEXT.md). `Work order` and `Session` are proposed terms:
agentic-toolkit's `CONTEXT.md` defines a shared term before this repository copies it. `CONTEXT.md`, the
REST contract and the Mac app call a session an **Execution** and a kind of work an **Action**.

## What exists

Most of the design below is not built. The repository holds:

| Part | State |
|---|---|
| [`contracts/rest-api`](contracts/rest-api/README.md) | the API between the server and its clients, as an OpenAPI contract |
| [`contracts/sessions-api`](contracts/sessions-api/README.md), [`contracts/notifications-api`](contracts/notifications-api/README.md) | the calls between the server's services, as OpenAPI contracts |
| [`contracts/session-tools`](contracts/session-tools) | the JSON Schemas of what a session sends through `ask` and `finish` |
| [`contracts/conversation`](contracts/conversation/README.md) | the JSON Schemas of the messages between the apps and `sessions`. Nothing serves or reads them |
| [`source/app`](source/app/README.md) | the Mac app, which runs on mock data or [signs in with Google](docs/google-sign-in.md) to the server: a web UI, a Tauri shell and a Go daemon, with [a script](source/app/README.md) that installs it; a release of it updates itself |
| [`source/server`](source/server) | the server's skeleton: one Go module with the programs `api`, `sessions` and `notifications`. `api` admits one Google account and serves only its version and health probes, and its `github check` command [proves the Factory App](docs/github-app.md) against a test issue; no route reaches GitHub. The other two serve only their health probes. The clients and stand-in servers of the contracts between the services, and the interfaces `notifications` delivers through with their in-memory stand-ins, are used by no program. Nothing stores data, and nothing releases or deploys the server |
| [`source/brand`](source/brand/README.md) | the icon |

The server does none of the Factory's work, and there is no MCP
connector and no session hook. The planned
work is on the
[backlog](https://github.com/pedromvgomes/agentic-toolkit-factory/issues?q=is%3Aissue+is%3Aopen+label%3Aagtk%3Ainitiative).

## Design

None of this section is built, but for what [What exists](#what-exists) lists.

### Components

```mermaid
flowchart TD
  Apps["Mac app and Android app"]
  API["api"]
  Sessions["sessions"]
  Notifications["notifications"]
  GitHub["GitHub"]
  Google["Google push"]

  subgraph Cloud["Claude Code cloud session"]
    Skill["agentic-toolkit skill"]
    Hooks["Hooks"]
  end

  Apps -->|"work orders, backlog, pull requests"| API
  Apps -->|"read, stop, pause sessions"| Sessions
  Apps <-->|"conversation WebSocket"| Sessions
  API -->|"add, remove, read sessions"| Sessions
  API -->|"notifications and changes"| Notifications
  Sessions -->|"notifications and changes"| Notifications
  Notifications -->|"change WebSocket"| Apps
  Notifications -->|"push"| Google --> Apps
  API <-->|"Factory App, and webhooks"| GitHub
  Sessions -->|"starts it through a routine"| Cloud
  Hooks -->|"steps, may I go on?"| Sessions
  Skill -->|"ask and finish, through MCP"| Sessions
  Skill -->|"code, issues, pull requests"| GitHub
```

The server is three services, each a program of one Go module with a PostgreSQL database of its own,
running as containers on k3s on the maintainer's own servers. The apps use one host, every path starts
`/factory/v1`, and all three accept the same Google sign-in on what the apps reach.

- **`api`** reads and writes GitHub, takes its webhooks and decides what may run. It takes the work
  orders, and stores only the covered repositories and their settings.
- **`sessions`** queues the sessions, runs at most three at once, starts and stops them, marks one that
  stops reporting as lost, and holds the conversation and the results. It knows nothing about GitHub.
  Only `api` creates or removes a session.
- **`notifications`** delivers everything the apps are told, the signal that something changed and the
  push. It knows nothing about GitHub or sessions.
- **The MCP connector** gives a session two tools. `ask` puts a question or a plan to the maintainer and
  returns the answer whenever it comes. `finish` hands over the result.
- **The hooks** report each step of a session and stop it when the server says so.
- **The apps** show what needs the maintainer. The Mac app is a web UI in a native shell, with a Go
  daemon that holds the sign-in.

Records of sessions and of what was sent are kept 45 days.

### One session

```mermaid
flowchart TD
  T["The maintainer queues an item or asks for work in the app"]
  C["api checks the work order and creates the session"]
  Q["sessions queues it"]
  F{"Fewer than three running?"}
  S["sessions starts a cloud session through the routine of its kind"]
  H{"Is the text the one it was started for?"}
  X["The session stops"]
  W["The skill works, and the hooks report each step"]
  D{"Needs a decision?"}
  A["ask: the session waits and holds no slot"]
  R["The maintainer answers in the app"]
  E["finish: the result is stored"]

  T --> C --> Q --> F
  F -->|"no, it waits"| Q
  F -->|"yes"| S --> H
  H -->|"no"| X
  H -->|"yes"| W --> D
  D -->|"yes"| A --> R --> W
  D -->|"no, the skill has ended"| E
```

A blocked item waits on GitHub and gets its session once unblocked. An implementing session ends with
an open pull request. Merging is the maintainer's, in the app or on GitHub.

### What it relies on

- **Only the maintainer starts work.** The server starts only what the maintainer queued or started in
  the app. A session writes to GitHub as the maintainer's own account, so the proof of a queuing is that
  GitHub names the Factory App as the one who queued. Each covered repository has an automatic pick-up
  switch, off unless switched on, and nothing picks work up on its own.
- **The server acts on GitHub only as the Factory App**, with tokens that hold only the permissions of
  their use, pull requests and merging included, and that each name one repository, but for the one that
  lists an installation's repositories. The maintainer chooses the covered repositories in the app, and
  the App's installations are only the candidates.
- **The internal routes rely on the cluster's mesh** to know who is calling. The services check no
  credential of their own there.
- **A skill's rules are followed by a model, not enforced.** A cloud session is less isolated than a
  container of the Factory's own would be, so branch protection, CI and the review of each pull
  request are what bound it.

What is trusted, and which risks are accepted, is in the [threat model](docs/THREAT_MODEL.md). The map
of the code that exists is in [ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Decisions

The records are in [`docs/adr/`](docs/adr/). These hold for the design above:

- [ADR 0005](docs/adr/0005-people-sign-in-with-google-and-callers-sign-webhooks.md): people sign in with Google.
- [ADR 0007](docs/adr/0007-values-in-agentic-prompts-are-delimited-as-data.md): values in prompts are delimited as data. What it says of steps does not hold (ADR 0013).
- [ADR 0010](docs/adr/0010-the-rest-api-is-an-openapi-contract.md): the REST API is an OpenAPI contract. The paths of the design start `/factory/v1` (ADR 0029).
- [ADR 0011](docs/adr/0011-the-worker-is-layered-and-reusable-code-comes-from-vipengele.md): the server is layered, and its reusable code comes from vipengele. What it says of TypeScript and Workers does not hold (ADR 0028). Amended by ADR 0029: the layers hold inside each service.
- [ADR 0012](docs/adr/0012-the-worker-deploys-from-a-toleo-release.md): only the maintainer starts a deploy. What it says of Workers and of the server's release does not hold (ADR 0028). Amended by ADR 0030.
- [ADR 0013](docs/adr/0013-the-first-version-runs-skills-not-workflow-definitions.md): the first version runs skills, not Workflow Definitions. It supersedes ADR 0004. Its container does not hold.
- [ADR 0015](docs/adr/0015-the-rest-api-is-shaped-by-resources.md): the REST API is shaped by resources, not by screens.
- [ADR 0016](docs/adr/0016-the-mac-apps-daemon-owns-the-sign-in.md): the Mac app's daemon owns the sign-in.
- [ADR 0017](docs/adr/0017-the-mac-app-is-a-tauri-shell-installed-by-script.md): the Mac app is a Tauri shell, installed by a script.
- [ADR 0019](docs/adr/0019-the-factory-has-one-github-app.md): the Factory has one GitHub App. Amended by ADR 0033: no user token, and its tokens are not limited to issues.
- [ADR 0020](docs/adr/0020-the-mac-app-updates-itself-with-tauris-updater.md): the Mac app updates itself with Tauri's updater.
- [ADR 0021](docs/adr/0021-the-agtk-factory-command-is-retired.md): the `agtk-factory` command is retired, because no container runs it.
- [ADR 0022](docs/adr/0022-the-mac-app-keeps-the-sign-in-through-usr-bin-security.md): the Mac app keeps the sign-in through `/usr/bin/security`.
- [ADR 0025](docs/adr/0025-the-server-signals-the-apps-over-a-websocket.md): the server signals the apps over a WebSocket. Amended by ADR 0035: `notifications` serves it.
- [ADR 0027](docs/adr/0027-the-server-states-why-a-queued-execution-waits.md): the server states why a queued session waits.
- [ADR 0028](docs/adr/0028-the-server-is-go.md): the server is Go. Amended by ADR 0029: its programs are `api`, `sessions` and `notifications`.
- [ADR 0029](docs/adr/0029-the-server-is-three-services.md): the server is three services, with their routes and who may call them.
- [ADR 0030](docs/adr/0030-the-services-run-as-containers-on-k3s.md): the services run as containers on k3s.
- [ADR 0031](docs/adr/0031-sessions-are-claude-code-cloud-sessions.md): sessions are Claude Code cloud sessions. It replaces ADRs 0002, 0006 and 0014.
- [ADR 0032](docs/adr/0032-records-are-kept-45-days-in-postgresql.md): records are kept 45 days in PostgreSQL. It replaces ADR 0008.
- [ADR 0033](docs/adr/0033-the-server-acts-on-github-only-as-the-factory-app.md): the server acts on GitHub only as the Factory App. Amended by ADR 0037: the token that lists repositories is over the whole installation.
- [ADR 0034](docs/adr/0034-covered-repositories-are-chosen-in-the-app.md): covered repositories are chosen in the app.
- [ADR 0035](docs/adr/0035-the-apps-hold-two-websockets-and-notifications-delivers.md): the apps hold two WebSockets, and `notifications` delivers what they are told. Amended by ADR 0036: the conversation sends what is open on connecting, and files on request.
- [ADR 0036](docs/adr/0036-one-connection-per-app-carries-every-sessions-conversation.md): one connection per app carries every session's conversation.
- [ADR 0037](docs/adr/0037-listing-an-installations-repositories-takes-a-token-over-all-of-it.md): listing an installation's repositories takes a token over all of it.

[ADR 0001](docs/adr/0001-model-sessions-are-launched-through-agentic-driver.md), on agentic-driver, is about
sessions started on a machine of one's own and has no part in cloud sessions.

ADRs 0002, 0006 and 0014 (replaced by 0031), 0008 (replaced by 0032), 0003 (replaced by 0019), 0009 and
0010 (the image) describe a design on Cloudflare containers that is dropped. They are kept as its record.

## Develop

The repo is set up with [gt](https://github.com/pedromvgomes/gt) (bare repo + worktrees,
governance in [`.gt-repo.yaml`](.gt-repo.yaml)), [agentic-toolkit](https://github.com/pedromvgomes/agentic-toolkit)
(agent configuration in [`.agentic-toolkit/`](.agentic-toolkit/), rendered by
`agtk sync`) and [lydite](https://github.com/lydite/lydite) (scanning, tests and coverage
gates declared in [`.lydite/`](.lydite/)).

The programs live under `source/`, one directory per project: two Go modules, `source/server`, the server,
and `source/app/daemon`; the npm packages [`source/brand`](source/brand/README.md), which holds the Factory's icon, and
[`source/app/ui`](source/app/ui/README.md), the Mac app's web UI; and the Cargo package
`source/app/shell`, the Mac app's window and menu bar icon. The [`Makefile`](Makefile) holds every
command, and CI calls the same targets: `gmake help` lists them, and `gmake ci` runs what a pull request
is held to but for the browser suite, the release build, which builds and smoke tests the Mac app, and
`toleo check`. [The Mac app's README](source/app/README.md) says what building the app needs.
`gmake dev-server` runs the server's three programs, `api`, `sessions` and `notifications`, on loopback, on ports 8787, 8789 and 8790, and
`gmake build-server` checks and builds the module. [The sign-in runbook](docs/google-sign-in.md) says how
to sign the Mac app in to `api` there, and [the Factory App runbook](docs/github-app.md) how to set the
App's secrets there and check them.
[`source/app/daemon`](source/app/daemon) is the Mac app's daemon, which answers the
[REST API contract](contracts/rest-api/README.md) on `127.0.0.1`: with mock data as `serve --mock`, and
otherwise from the server, as the Google account that [signed in](docs/google-sign-in.md). The app starts it
with `--credential-stdin`, and then it answers only requests that carry the app's credential.

```sh
gt clone pedromvgomes/agentic-toolkit-factory   # runs agtk sync through .gt.yaml
gmake install && gmake ci
lydite scan --dir .
lydite test --dir .
```

## Licence

[MIT](LICENSE)

## Releases

[toleo](https://github.com/pedromvgomes/toleo) releases one module
([`.toleo.yaml`](.toleo.yaml)):

| Module | Tag | Its GitHub Release carries |
|---|---|---|
| `source/app` | `source/app/vX.Y.Z` | the Mac app's archive, its `checksums.txt`, the signatures `checksums.txt.minisig` and `factory-app_darwin_arm64.tar.gz.minisig`, and `latest.json`, which [the install script and the app](source/app/README.md) download and check |

toleo opens a release pull request from the Conventional Commit history, and merging it runs the build
stage ([`toleo-build.yml`](.github/workflows/toleo-build.yml)) at the release commit: the app's build and
smoke tests on macOS. toleo then tags, the ship stage
([`toleo-ship.yml`](.github/workflows/toleo-ship.yml)) signs the app's checksums and archive
and writes `latest.json`, and toleo publishes.
Nobody pushes a tag. A pull request title is release-note text, because squash merge makes it the commit
subject.
