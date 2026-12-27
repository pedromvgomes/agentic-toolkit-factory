# agentic-toolkit-factory

The **Factory** runs [agentic-toolkit](https://github.com/pedromvgomes/agentic-toolkit)
**Workflow Definition**s as **Workflow Execution**s: one container per Execution, supervised by a
Durable Object, with a fixed number of slots for what starts from the queue. It acts as the **Factory App**,
with issue permissions and no access to code. Code-capable work uses a per-Execution token of a second
GitHub App, narrowed to one repository and never placed in the container
([ADR 0003](docs/adr/0003-code-access-comes-from-a-per-execution-token-of-a-second-app.md)).

The vocabulary is agentic-toolkit's; see [CONTEXT.md](CONTEXT.md).

## Vocabulary of this design

These terms belong to this design and are not in CONTEXT.md. The **Launcher** is the part of
`agtk-factory` that starts every model session through agentic-driver, naming a provider and
leaving the CLI invocation to the driver. A **Lease** is a hold on a model provider that an
agentic step takes while it runs (claude has 3, openai has 1); it has a TTL and is kept alive
while the step runs, so a lease held by a dead container expires. A **Checkpoint** is what the
Durable Object records after every step, so an interrupted Execution resumes from its last
successful step. The **Outbound Worker** intercepts the container's outbound requests: it swaps
placeholder credentials for the real ones per host, and it is the container's only path to the
Durable Object, through a reserved internal host.

## Architecture

### Components

```mermaid
flowchart LR
  People["People and the macOS app"]
  Callers["Webhook callers"]
  GitHub["GitHub"]
  Models["Anthropic and OpenAI hosts"]

  subgraph CF["Cloudflare"]
    Worker["Worker: API and auth"]
    DO["Durable Object: supervisor, leases, SQLite"]
    R2["R2: transcripts"]
    OW["Outbound Worker: credential injection, reserved internal host"]
    subgraph Box["Per-Execution container"]
      Engine["hatua engine"]
      Driver["agentic-driver"]
      Tools["agtk and lydite"]
    end
  end

  subgraph Apps["GitHub Apps"]
    FApp["Factory App: issues only"]
    CApp["Code-capable App: per-Execution token"]
  end

  People -->|"Google sign-in"| Worker
  Callers -->|"HMAC-signed webhooks"| Worker
  Worker --> DO
  DO --> R2
  DO --> Box
  Worker --> FApp
  Worker -->|"mints token"| CApp
  FApp --> GitHub
  CApp --> GitHub
  Engine --> Driver
  Engine --> Tools
  Box -->|"all egress"| OW
  OW -->|"reserved internal host"| DO
  OW -->|"injects credentials"| Models
  OW -->|"injects token"| GitHub
```

### One Workflow Execution

```mermaid
flowchart TD
  T["Trigger: label or webhook"]
  R["Worker reads the Workflow Definition at default-branch head, resolved to a commit SHA"]
  Q["Durable Object queues the Execution"]
  S["Durable Object starts it when fewer than 3 are running"]
  C["Container starts with the hatua engine"]
  N{"Next step"}
  D["Deterministic step runs in the engine process"]
  A["Agentic step takes a provider lease"]
  O["Model CLI request goes through the Outbound Worker, which injects credentials"]
  K["Durable Object records a checkpoint"]
  X["Outcome reached, Durable Object stops the Execution"]
  V["Record kept 90 days: SQLite and R2"]

  T --> R --> Q --> S --> C --> N
  N -->|"deterministic"| D --> K
  N -->|"agentic"| A --> O --> K
  K -->|"more steps"| N
  K -->|"done"| X --> V
```

## Decisions

- [ADR 0001](docs/adr/0001-model-sessions-are-launched-through-agentic-driver.md): model sessions are launched through agentic-driver.
- [ADR 0002](docs/adr/0002-subscription-credentials-are-injected-and-never-enter-the-container.md): subscription credentials are injected and never enter the container.
- [ADR 0003](docs/adr/0003-code-access-comes-from-a-per-execution-token-of-a-second-app.md): code access comes from a per-Execution token of a second GitHub App.
- [ADR 0004](docs/adr/0004-the-factorys-unit-is-the-workflow-definition.md): the Factory's unit is the Workflow Definition.
- [ADR 0005](docs/adr/0005-people-sign-in-with-google-and-callers-sign-webhooks.md): people sign in with Google and callers sign webhooks.
- [ADR 0006](docs/adr/0006-one-container-per-execution-supervised-by-a-durable-object.md): one container per Execution, supervised by a Durable Object.
- [ADR 0007](docs/adr/0007-values-in-agentic-prompts-are-delimited-as-data.md): values in agentic prompts are delimited as data.
- [ADR 0008](docs/adr/0008-execution-records-live-in-durable-object-sqlite-and-r2.md): Execution records live in Durable Object SQLite and R2.
- [ADR 0009](docs/adr/0009-the-image-is-rebuilt-from-its-bill-of-materials.md): the image is rebuilt from its bill of materials.
- [ADR 0010](docs/adr/0010-the-image-is-built-on-wolfi-base.md): the image is built on wolfi-base.

## Develop

The repo is set up with [gt](https://github.com/pedromvgomes/gt) (bare repo + worktrees,
governance in [`.gt-repo.yaml`](.gt-repo.yaml)), [agentic-toolkit](https://github.com/pedromvgomes/agentic-toolkit)
(agent configuration in [`.agentic-toolkit/`](.agentic-toolkit/), rendered by
`agtk sync`) and [lydite](https://github.com/lydite/lydite) (scanning, tests and coverage
gates declared in [`.lydite/`](.lydite/)).

The programs live under `source/`, one directory per project: Go modules, and the npm packages
[`source/brand`](source/brand/README.md), which holds the Factory's icon, and
[`source/app/ui`](source/app/ui/README.md), the Mac app's web UI. The [`Makefile`](Makefile) holds every
command, and CI calls the same targets: `gmake help` lists them, and `gmake ci` runs what a pull request
is held to but for the browser suite.
[`source/app/daemon`](source/app/daemon) is the Mac app's daemon, whose `serve --mock` answers the
[REST API contract](contracts/rest-api/README.md) with mock data on `127.0.0.1`. The Factory itself is
[`source/factory`](source/factory), which builds `agtk-factory`, a CLI on
`go.vipengele.org/cli`. Its `run <definition>` command takes a Workflow Definition and returns
an error because the Factory has no engine to execute one; `version` (`--json`) comes from the
framework.

```sh
gt clone pedromvgomes/agentic-toolkit-factory   # runs agtk sync through .gt.yaml
cd source/factory && go test -race ./...
lydite scan --dir .
lydite test --dir .
```

## Licence

[MIT](LICENSE)

## Releases

Releases are plain `vX.Y.Z` tags made by [toleo](https://github.com/pedromvgomes/toleo)
(configured in [`.toleo.yaml`](.toleo.yaml)): it opens a release pull request from the
Conventional Commit history, and merging it runs the build stage
([`toleo-build.yml`](.github/workflows/toleo-build.yml)), which tests and runs GoReleaser
([`source/factory/.goreleaser.yaml`](source/factory/.goreleaser.yaml)) at the release commit. toleo
then tags it and publishes a GitHub Release with the `agtk-factory` archives for linux and darwin
(amd64, arm64) and their `checksums.txt`. Nobody pushes a tag. A pull request title is
release-note text, because squash merge makes it the commit subject.
