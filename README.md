# agentic-toolkit-factory

The **Factory** runs [agentic-toolkit](https://github.com/pedromvgomes/agentic-toolkit)'s work without
a person at a terminal. It runs four predefined **Action**s: detail, plan, implement and review. Each
is an agentic-toolkit skill run as a Claude Code cloud session on the maintainer's subscription. A
server starts and watches the sessions, and the maintainer answers their questions in an app.

It serves one person: the maintainer, with their own repositories and their own subscription.

The vocabulary is in [CONTEXT.md](CONTEXT.md).

## What exists

Most of the design below is not built. The repository holds:

| Part | State |
|---|---|
| [`contracts/rest-api`](contracts/rest-api/README.md) | the API between the server and its clients, as an OpenAPI contract |
| [`contracts/session-tools`](contracts/session-tools) | the JSON Schemas of what a session sends through `ask` and `finish` |
| [`source/app`](source/app/README.md) | the Mac app, which runs on mock data or [signs in with Google](docs/google-sign-in.md) to the server: a web UI, a Tauri shell and a Go daemon, with [a script](source/app/README.md) that installs it; a release of it updates itself |
| [`source/server`](source/server) | the server's skeleton: three Cloudflare Workers, `api`, `github-sync` and `sessions`, and the packages they share. `api` admits one Google account and serves only its version, the other two refuse every request, and the two D1 databases hold no table. A release deploys nothing; [the runbook](docs/DEPLOY.md) says how to deploy one |
| [`source/brand`](source/brand/README.md) | the icon |

The server does none of the Factory's work, and there is no MCP service and no session hook. The planned
work is on the
[backlog](https://github.com/pedromvgomes/agentic-toolkit-factory/issues?q=is%3Aissue+is%3Aopen+label%3Aagtk%3Ainitiative).

## Design

### Components

```mermaid
flowchart LR
  Apps["Mac app and Android app"]
  GitHub["GitHub"]

  Server["Server: API, queue, supervision"]
  MCP["MCP service: ask and finish"]
  Records[("Records, 90 days")]

  subgraph Cloud["Claude Code cloud session"]
    Skill["agentic-toolkit skill"]
    Hooks["Hooks"]
  end

  Apps -->|"Google sign-in"| Server
  Server --> Records
  Server <--> MCP
  Server -->|"starts it through a routine"| Cloud
  Hooks -->|"steps, may I go on?"| Server
  Skill -->|"questions, plan, result"| MCP
  Skill -->|"code, issues, pull requests"| GitHub
  Server -->|"Factory App: issues, and as the maintainer"| GitHub
```

- **The server** is the only way to the data. It queues Executions, runs at most three at once, starts
  each as a cloud session, and marks one that stops reporting as lost.
- **The MCP service** gives a session two tools. `ask` puts a question or a plan to the maintainer and
  returns the answer whenever it comes. `finish` hands over the result.
- **The hooks** report each step of a session and stop it when the server says so. They hold a key
  that works for that one run.
- **The apps** show what needs the maintainer. The Mac app is a web UI in a native shell, with a Go
  daemon that holds the sign-in.

### One Execution

```mermaid
flowchart TD
  T["The maintainer queues an item or starts an Action in the app"]
  Q["The server queues the Execution"]
  F{"Fewer than three running?"}
  S["The server starts a cloud session with a one-time code"]
  K["A hook exchanges the code for this run's key"]
  W["The skill works, and the hooks report each step"]
  D{"Needs a decision?"}
  A["ask: the session waits and holds no slot"]
  R["The maintainer answers in the app"]
  E["finish: the result is stored"]

  T --> Q --> F
  F -->|"no, it waits"| Q
  F -->|"yes"| S --> K --> W --> D
  D -->|"yes"| A --> R --> W
  D -->|"no, the skill has ended"| E
```

An implementing Execution ends with an open pull request. Merging is the maintainer's.

### What it relies on

- **Only the maintainer starts work.** A session writes to GitHub as the maintainer's own account, so
  a label alone proves nothing. The server starts only what its own record says was queued or started
  in the app.
- **The server touches issues only when it acts as itself.** The Factory has one GitHub App, the
  Factory App. As that App the server takes tokens with issue permissions only, and it acts as the
  maintainer through the App's user token.
- **A skill's rules are followed by a model, not enforced.** A cloud session is less isolated than a
  container of the Factory's own would be, so branch protection, CI and the review of each pull
  request are what bound it.

What is trusted, and which risks are accepted, is in the [threat model](docs/THREAT_MODEL.md). The map
of the code that exists is in [ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Decisions

The records are in [`docs/adr/`](docs/adr/). These hold for the design above:

- [ADR 0005](docs/adr/0005-people-sign-in-with-google-and-callers-sign-webhooks.md): people sign in with Google.
- [ADR 0007](docs/adr/0007-values-in-agentic-prompts-are-delimited-as-data.md): values in prompts are delimited as data. What it says of steps does not hold (ADR 0013).
- [ADR 0010](docs/adr/0010-the-rest-api-is-an-openapi-contract.md): the REST API is an OpenAPI contract.
- [ADR 0011](docs/adr/0011-the-worker-is-layered-and-reusable-code-comes-from-vipengele.md): the server is layered, and its reusable code comes from vipengele. `source/server` is TypeScript on Cloudflare Workers.
- [ADR 0012](docs/adr/0012-the-worker-deploys-from-a-toleo-release.md): the server deploys only from a toleo release.
- [ADR 0013](docs/adr/0013-the-first-version-runs-skills-not-workflow-definitions.md): the first version runs skills, not Workflow Definitions. It supersedes ADR 0004. Its container does not hold.
- [ADR 0015](docs/adr/0015-the-rest-api-is-shaped-by-resources.md): the REST API is shaped by resources, not by screens.
- [ADR 0016](docs/adr/0016-the-mac-apps-daemon-owns-the-sign-in.md): the Mac app's daemon owns the sign-in.
- [ADR 0017](docs/adr/0017-the-mac-app-is-a-tauri-shell-installed-by-script.md): the Mac app is a Tauri shell, installed by a script.
- [ADR 0019](docs/adr/0019-the-factory-has-one-github-app.md): the Factory has one GitHub App.
- [ADR 0020](docs/adr/0020-the-mac-app-updates-itself-with-tauris-updater.md): the Mac app updates itself with Tauri's updater.
- [ADR 0021](docs/adr/0021-the-agtk-factory-command-is-retired.md): the `agtk-factory` command is retired, because no container runs it.
- [ADR 0022](docs/adr/0022-the-mac-app-keeps-the-sign-in-through-usr-bin-security.md): the Mac app keeps the sign-in through `/usr/bin/security`.

[ADR 0001](docs/adr/0001-model-sessions-are-launched-through-agentic-driver.md), on agentic-driver, is about
sessions started on a machine of one's own and has no part in cloud sessions.

ADRs 0002, 0003, 0006, 0008, 0009, 0010 (the image) and 0014 describe a design on Cloudflare
containers that is dropped. They are kept as its record.

## Develop

The repo is set up with [gt](https://github.com/pedromvgomes/gt) (bare repo + worktrees,
governance in [`.gt-repo.yaml`](.gt-repo.yaml)), [agentic-toolkit](https://github.com/pedromvgomes/agentic-toolkit)
(agent configuration in [`.agentic-toolkit/`](.agentic-toolkit/), rendered by
`agtk sync`) and [lydite](https://github.com/lydite/lydite) (scanning, tests and coverage
gates declared in [`.lydite/`](.lydite/)).

The programs live under `source/`, one directory per project: a Go module, `source/app/daemon`; `source/server`,
the server's pnpm workspace; the npm packages [`source/brand`](source/brand/README.md), which holds the Factory's icon, and
[`source/app/ui`](source/app/ui/README.md), the Mac app's web UI; and the Cargo package
`source/app/shell`, the Mac app's window and menu bar icon. The [`Makefile`](Makefile) holds every
command, and CI calls the same targets: `gmake help` lists them, and `gmake ci` runs what a pull request
is held to but for the browser suite, the release build, which builds and smoke tests the Mac app, and
`toleo check`. [The Mac app's README](source/app/README.md) says what building the app needs.
`gmake dev-server` runs the server's three Workers on `localhost`, on ports from 8787, and
`gmake build-server` bundles each and holds it to Cloudflare's size limit, reaching no account.
[`source/server/workers/api/scripts`](source/server/workers/api/scripts/README.md) says how to sign in to
the `api` Worker there.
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

[toleo](https://github.com/pedromvgomes/toleo) releases two modules
([`.toleo.yaml`](.toleo.yaml)):

| Module | Tag | Its GitHub Release carries |
|---|---|---|
| `source/app` | `source/app/vX.Y.Z` | the Mac app's archive, its `checksums.txt`, the signatures `checksums.txt.minisig` and `factory-app_darwin_arm64.tar.gz.minisig`, and `latest.json`, which [the install script and the app](source/app/README.md) download and check |
| `source/server` | `source/server/vX.Y.Z` | nothing: [`deploy_workers.yml`](.github/workflows/deploy_workers.yml) deploys the tag, as [the runbook](docs/DEPLOY.md) says |

toleo opens a release pull request from the Conventional Commit history, and merging it runs the build
stage ([`toleo-build.yml`](.github/workflows/toleo-build.yml)) at the release commit: the app's build and
smoke tests on macOS. toleo then tags, the ship stage
([`toleo-ship.yml`](.github/workflows/toleo-ship.yml)) signs the app's checksums and archive
and writes `latest.json`, and toleo publishes.
Nobody pushes a tag. A pull request title is release-note text, because squash merge makes it the commit
subject.
