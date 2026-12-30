# Architecture

Read this before changing a module boundary, a dependency between modules or a component. The terms
are in [CONTEXT.md](../CONTEXT.md), the decisions in [`docs/adr/`](adr/), and what is trusted in the
[threat model](THREAT_MODEL.md).

## Overview

The Factory is meant to run agentic-toolkit's work without a person starting it. The repository holds
independent projects: a command, the Mac app's daemon, web UI, shell, install script and release signing script, the API contract, the schemas of
a session's tools and the icon. They meet in files, not in imports, but for the daemon, which imports the
Go package that embeds the contract, and the web UI, which imports the palette and a drawing of the icon and
holds types generated from the contract.
The command has no engine, so `run` returns an error for every argument. The daemon only serves mock
data and there is no other server. The web UI reads its data and sends its actions through the daemon, on
mock data only: without mock data it has no server to call.

The Cloudflare design in ADRs 0002, 0003, 0006, 0008, 0009, 0010 (the image) and 0014 is dropped:
nothing of it is built or planned.

## Code map

| Path | Purpose | Depends on |
|---|---|---|
| `source/factory` | `agtk-factory`, a CLI. `main.go` builds the app, `internal/command/run` is the `run` command. The framework provides `version` | `go.vipengele.org/cli` |
| `source/app/daemon` | `agtk-factory-app-daemon`, a CLI. `internal/command/serve` is the `serve` command, `internal/mock` the server that answers the contract from the cases in `internal/mock/cases/`, one file for each domain of the contract | `contracts/rest-api`, through a `replace` in its `go.mod`; `go.vipengele.org/cli` and `go.vipengele.org/httpserver`, whose `openapi` module chooses the case and refuses what the contract does not define |
| `source/app/ui` | The Mac app's web UI, a private npm package: a page that `vite` serves in development and builds into `dist/`. `src/api/` has the client, the types and the queries that every screen reads through, `src/host/` what the page reaches outside itself, `src/window/` the sidebar and `src/screens/` the screens | `source/brand`, whose `palette.json` and `svg/app-icon.svg` it imports; the bundle of `contracts/rest-api`, from which `src/api/contract.ts` is generated; the daemon's binary, beside the page in development and in the browser suite; TanStack Query; vipengele's TypeScript client; React and vipengele's React packages |
| `source/app/shell` | The Mac app, a Tauri program in Rust. `main.rs` has the window, the menu bar icon and the page's commands, `update.rs` looks for a newer release and installs it with Tauri's updater, `daemon.rs` runs the daemon's process, `settings.rs` keeps what the app remembers, `github.rs` opens GitHub in the browser, `only_copy.rs` keeps the app to one copy per user, `capabilities/` and `tauri.conf.json` say what the page may do | The daemon's binary and the page's `dist/`, which the `Makefile` builds into the bundle; PNGs in `icons/` drawn from `source/brand`; Tauri and `tauri-plugin-updater`; GitHub's releases, with what `toleo-ship.yml` adds to them |
| `source/app/install.sh` | Installs and updates the Mac app in `~/Applications`, or in the folder `FACTORY_APP_FOLDER` names, from a release or from a folder that holds a build. `install_test.sh` beside it is its test | the two files `build-app` writes, the archive and `checksums.txt`; for a release, also the signature `toleo-ship.yml` makes and minisign, which it downloads; GitHub's releases; what macOS ships |
| `source/app/sign_release.sh` | Signs one release's `checksums.txt` and archive and writes its `latest.json`. `sign_release_test.sh` beside it is its test | minisign and `jq`; the public keys in `install.sh` and `shell/tauri.conf.json` |
| `contracts/rest-api` | The OpenAPI contract between the Factory's server and its clients. `openapi.yaml` lists every path, `domains/` has one file for each domain, `common.yaml` holds the shared parts, `rules.js` the repository's own lint rules. `openapi.bundle.json` is the whole contract in one file, which the Go package beside it embeds | nothing in the repository |
| `contracts/session-tools` | The JSON Schemas of what a session hands to the Factory through its `ask` and `finish` tools, with examples that `schemas.test.js` holds to them | nothing in the repository |
| `source/brand` | The icon's SVGs, `palette.json` and the command that draws PNGs from them | nothing in the repository |
| `spikes/` | Throwaway experiments with their results. No component, not built by CI | nothing in the repository |

## Invariants

The code:

- **Invariant:** nothing builds at the repository root; each project under `source/` has its own
  module or package and a component in `.lydite/components.yml` (`.agentic-toolkit/repo.md`).
- **Invariant:** `agtk-factory` adds no `version` command of its own, because the framework owns it
  and a second one makes the command tree invalid (`source/factory/main.go`).
- **Invariant:** an SVG is the source of every PNG of the icon, and no PNG is edited by hand
  (`source/brand/test/render.test.ts`).

The Mac app:

- **Invariant:** the daemon makes the sign-in and every call to the Factory's server; the page and the
  shell never hold the Google token ([ADR 0016](adr/0016-the-mac-apps-daemon-owns-the-sign-in.md)).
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
- **Invariant:** every path starts with `/api/v<N>/`. Once something implements the contract, removing
  or changing a response field needs the next version (ADR 0010).
- **Invariant:** every object schema refuses properties it does not define, and every answer and error
  code has an example (`rules.js`).

The web UI:

- **Invariant:** no screen calls `fetch`. It reads and acts on the Factory through the hooks in
  `source/app/ui/src/api/queries.ts`.

## Boundaries

- **The Mac app** is a page, a shell and a daemon. The page reaches the shell through the Tauri host in
  `source/app/ui/src/host/`, whose commands read and set the app's state, give the daemon's address
  and credential, and open an address on `https://github.com/` in the maintainer's browser. The shell
  starts `serve --mock --credential-stdin` while mock data is on, writes the credential to its standard
  input and reads the address from its first output line. The page calls the daemon over HTTP on
  `127.0.0.1`. In a browser, the browser host stands in and names a daemon on `127.0.0.1:4710` that asks
  for no credential, which `gmake dev-app-ui` and the browser suite start with `serve --mock`. The host
  keeps the choice of repositories, apart for mock data and for the real Factory. The shell keeps
  `settings.json` in the app's configuration folder and registers the login item with macOS.
  A release build also connects to GitHub, without a token, to look for a newer version and to download
  it. See the [threat model](THREAT_MODEL.md).
- **GitHub Actions** builds, tests and publishes. `ci-*.yml` and the `toleo-build`, `toleo-ship`
  and `toleo-validate` workflows belong to this repository; `gt` renders the rest from
  `.gt-repo.yaml` and `toleo` from `.toleo.yaml`.
- **GitHub Releases** carries the `agtk-factory` archives, tagged `vX.Y.Z`, and, tagged
  `source/app/vX.Y.Z`, the Mac app's archive, checksums, their signature, the archive's signature and
  `latest.json`. `toleo` releases `source/factory` and
  `source/app` each on its own version, both built by `toleo-build.yml`. `toleo-ship.yml` signs the
  app's checksums and archive, writes `latest.json` and ships nothing for `source/factory`. A release is the merge of the pull request `toleo`
  opens; nobody pushes a tag, and no tag triggers a release.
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
  starts inside Playwright's image, `toleo check`, and the release build of `agtk-factory`.
- **Checks:** `.lydite/` declares what is scanned, tested and gated. The Go package of
  `contracts/rest-api` is a component, and `contracts/session-tools` is not. The `npm test` of each is
  what checks the contract and the schemas.
- **Reading data:** TanStack Query decides when the web UI reads and keeps the answers, over the one client in
  `source/app/ui/src/api/`. `refusal.tsx` there has the words for a refused read or action.
- **The release build** runs on every pull request that CI builds: `ci-build.yml` calls `toleo-build.yml`
  for both modules at version `v0.0.0`. The app's is on a macOS runner and checks that the app starts,
  ends its daemon and installs over itself. `toleo check` runs there too, so every `go.mod` is listed or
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
