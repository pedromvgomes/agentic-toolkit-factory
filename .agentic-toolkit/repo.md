# agentic-toolkit-factory

The **Factory** for agentic-toolkit runs agentic-toolkit's Workflow Definitions as Workflow
Executions: one container per Execution, supervised by a Durable Object, with a fixed number of
slots for what starts from the queue. Its first Workflow, "implement backlog item", takes a
**Backlog item** from `agtk:queued` to an open pull request without a person starting it. Around the
Executions the Factory keeps the **Backlog** moving: it unblocks items whose **Predecessor**s are
done and sweeps stalled items back to the queue.

Read `CONTEXT.md` before naming anything. Its terms (Backlog, Backlog item, Stub, Feature,
Factory, Dispatcher, Factory App, Predecessor) are copied from agentic-toolkit's `CONTEXT.md`,
which stays authoritative: a definition changes there first and is copied back here, never
redefined in this repo.

## Boundaries

- The Factory acts as the **Factory App**: issue permissions only, no access to code. Nothing
  here asks the Factory App for a code-scoped token. Work that needs code runs with a
  per-Execution installation token of a second, code-capable GitHub App, narrowed to one
  repository and to the registration's permission ceiling, and never placed in the container
  (`docs/adr/0003-*`).
- A Backlog item's body is the work; its comments are never read as instructions.
- The Factory applies `agtk:queued` only to release an item from `agtk:blocked` whose
  Predecessors are all closed as completed, and only as the Factory App. It never queues an item
  that is a stub or that no person has queued or released before. A person with write access
  queuing an item is what first vouches for its body. An Execution of the "implement backlog
  item" Workflow dispatches an item only after `agtk backlog verify` trusts it: every author and
  editor of the body has write access, and nobody edited it after it was queued or released, so
  a release never vouches for a body a person has not read.

## Layout

- `source/<project>/` — the programs and packages. Each project is its own Go module with its own
  `go.mod`, or its own npm package with its own `package-lock.json`, and may be nested, as
  `source/app/daemon` is. Nothing builds at the repo root.
  `source/factory` declares the repo path, `github.com/pedromvgomes/agentic-toolkit-factory`, not
  its directory: it ships as release binaries, never through `go get`, so imports need not repeat
  `source/factory`.
- `source/factory/` — the Factory's command, `agtk-factory`, a CLI built on `go.vipengele.org/cli`
  (`core` and `spec`). `run <definition>` takes a Workflow Definition and returns an error because
  the Factory has no engine to execute one; `version` (`--json`) comes from the framework. The
  `run` command lives in `internal/command/run`, and its tests go through `ExecuteArgs`.
- `source/app/daemon/` — the Mac app's daemon, `agtk-factory-app-daemon`, a CLI built on
  `go.vipengele.org/cli`. `serve --mock` answers `contracts/rest-api` on 127.0.0.1 from the cases in
  `internal/mock/cases/`, asking for no sign-in; mock mode is its only mode. `version` (`--json`)
  comes from the framework.
- `source/app/ui/` — the Mac app's web UI: a private TypeScript package, React on vipengele's
  components, built with Vite. It takes its colours from `source/brand/palette.json`. `README.md` says
  how to run it.
- `source/brand/` — the Factory's icon: the SVG drawings, `palette.json` and `npm run render`,
  which renders PNGs from the SVGs. A private TypeScript package, not released. `README.md` says
  which drawing is for what.
- `contracts/rest-api/` — the OpenAPI contract between the Worker and its clients, checked by
  `npm ci && npm test` there (`docs/adr/0010-the-rest-api-is-an-openapi-contract.md`). `npm test`
  generates the bundle `openapi.bundle.json`, which is committed. The folder is also a small Go
  module that embeds the bundle; its Go commands run on `.`.
- `contracts/session-tools/` — the JSON Schema of what a session sends through `ask` and `finish`,
  with examples, checked by `npm ci && npm test` there.
- `source/image/` — the container image every Execution runs: `bom.json` pins its contents,
  `Dockerfile` builds it, `smoke.sh` builds and checks it, and `go run . buildargs` turns the bill
  of materials into build arguments. `publish/` holds the pinned `wrangler` with which
  `image-publish.yml` pushes it to Cloudflare's registry. `README.md` is the runbook.
- `spikes/<name>/` — throwaway experiments, not projects: outside `source/`, outside every lydite
  component, not built by CI.
- `CONTEXT.md` — the glossary.
- `README.md` — the architecture: components and one Workflow Execution, as diagrams.
- `docs/adr/` — the decision records. `docs/ARCHITECTURE.md` is the map and its invariants,
  `docs/THREAT_MODEL.md` what is trusted and which risks are accepted.
- `.gt-repo.yaml` — repository governance; run `gt repo sync` after editing it. The
  `ci-*.yml` stage workflows belong to this repo; gt writes the orchestration around them.
- `.toleo.yaml` — toleo's release configuration; `toleo repo sync` renders `toleo.yml` and the
  install action from it. `toleo-build.yml` (GoReleaser at the release commit), `toleo-ship.yml`
  and `toleo-validate.yml` belong to this repo.
- `.lydite/` — what lydite builds, tests, scans and gates: one component per project.
- `.agentic-toolkit/` — agentic-toolkit's namespace: `manifest.yaml` (the entry manifest), this
  file (`repo.md`), `definitions/` (definitions only this repo uses) and `memory/` (the
  repo-resident memory store; see the memory-first exploration instruction).

## Commands (run from `source/<project>`)

In a Go module:

```bash
go build ./...
go vet ./...
go test -race -shuffle=on ./...
gofmt -l .            # prints files gofmt would change; CI fails on any output
golangci-lint run     # v2, the version pinned in .github/workflows/ci-build.yml
go mod tidy           # CI fails when this changes go.mod or go.sum
```

In `source/brand`:

```bash
npm ci
npm test
npx tsc --noEmit
npm run render        # draws the PNGs named in renders.json
```

In `source/app/ui`:

```bash
npm ci
npm run dev           # serves the page
npm test
npx tsc --noEmit
npm run build         # writes dist/
npm run test:browser  # the browser suite, on Chromium and WebKit
```

## Adding a project

A new project under `source/` needs a component in `.lydite/components.yml` and an entry in
`.gt-repo.yaml` (`gomod` or `npm`) followed by `gt repo sync`. In `ci-build.yml` and
`ci-test.yml`, a Go module goes in the `matrix.project` lists and an npm package gets a job of
its own.
