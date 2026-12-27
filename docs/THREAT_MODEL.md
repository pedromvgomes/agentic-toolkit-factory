# Threat model

Read this before writing, reviewing or triaging code that touches access, secrets, personal data,
logging, untrusted input or network exposure. To report a vulnerability, see
[SECURITY.md](../SECURITY.md).

## What this is and where it runs

The repository holds `agtk-factory` (`source/factory`), a command-line tool whose `run` command
executes nothing; the Mac app's daemon (`source/app/daemon`) and web UI (`source/app/ui`); a container image, which no running
service uses (`source/image`); the REST API contract between the Factory's server and its clients
(`contracts/rest-api`); the JSON Schemas of a session's `ask` and `finish`
(`contracts/session-tools`); and the Factory's icon (`source/brand`).

Outside `spikes/`, which holds throwaway experiments, three things listen on a network: the daemon, the
only code that serves the API; while a developer runs `npm run dev` in `source/app/ui`, Vite's
development server on `localhost`, which serves the files of that project and of `source/brand`; and,
while the browser suite (`npm run test:browser`) runs there, on a developer's machine or in CI, Vite's
preview server on `127.0.0.1:4173`, which serves the built page from `dist/`. The
daemon's one mode, `serve --mock`, listens on `127.0.0.1` and answers from cases
built into the binary. It stores nothing, holds no credential and connects to nothing. Credentials are
used only in GitHub Actions.

The web UI is a page that runs in a browser and reads no data from the Factory. What it reaches
outside itself, in a browser, is a stand-in that keeps three things in the browser's `localStorage`:
whether mock data is on, the appearance, and whether somebody is signed in, which nothing in the page
writes. None of them is a secret.

The Cloudflare design in ADRs 0002, 0003, 0006, 0008 and 0014 is paused and not built, so this document
does not cover it.

## What we protect

1. The private key of the automation GitHub App, held in the GitHub environment `gt-bot`: with it
   `.github/workflows/dependabot-auto-merge.yml` merges into the default branch.
2. The Cloudflare API token, held in the environment `cloudflare`: it publishes the image
   (`.github/workflows/image-publish.yml`).
3. The release job's write token (`.github/workflows/toleo.yml`): it tags and publishes the
   `agtk-factory` binaries.
4. The content of the image.

## Who is trusted

- **The maintainers of this repository**, with what they merge, release and configure.
- **The operator who runs or configures the software**, with its settings and everything their account
  can already do.
- **People with write access to a covered repository**, with the text of its issues and what a
  session does with it. Whoever opened an issue can edit it without write access, so an issue is
  trusted only when everybody who wrote or edited it has write access.
- **One Google account**, the one on the API's allowlist, with every route of the API
  ([ADR 0005](adr/0005-people-sign-in-with-google-and-callers-sign-webhooks.md)).

Trust in a party does not extend to the content of a change under review. That is untrusted whoever
wrote it.

## Untrusted input

| Input | Enters at | Before it is used |
|---|---|---|
| The content of a pull request, forks included | `.github/workflows` | never runs where a stored secret is in reach (see [Secrets and releases](#secrets-and-releases)) |
| Issue text and comments that somebody without write access to a covered repository wrote or edited | the GitHub issues a session reads | a session reads them only through the Factory, which checks who wrote and edited them at every read and withholds these (`startExecution` in `contracts/rest-api/domains/executions.yaml`) |
| Titles, branch names, issue and comment text | `.github/workflows` | passed to a script through `env:`, never as an expression inside `run:` |
| Files downloaded into the image | `source/image/Dockerfile` | verified against the SHA-256 in `source/image/bom.json`; the base image and the sandbox shim are pinned by digest |
| Any other tool a workflow downloads | `.github/workflows`, `.github/actions` | pinned to a version, and verified against a checksum or a signature when a script fetches it, unless accepted below |
| A request to the API | `contracts/rest-api` | refused when it holds anything the contract does not define ([ADR 0010](adr/0010-the-rest-api-is-an-openapi-contract.md)) |
| A request to the daemon's port, from any program on the machine or a web page open in its browser | `source/app/daemon/internal/mock/server.go` | refused when it holds anything the contract does not define, when it carries an `Origin` that `--allow-origin` does not list, and, by `go.vipengele.org/httpserver`, when its `Host` is neither `localhost` nor an IP address |

## Entry points of the API

The contract defines them, and code that serves them keeps these rules:

- Every route needs a Google ID token whose audience is one of the Factory's own client IDs and whose
  account is on the allowlist (ADR 0005).
- `GET /api/v1/github/callback` is an exception. A single-use state, issued to the signed-in
  account, protects it (`contracts/rest-api/domains/github-connection.yaml`).
- The daemon's mock mode is the other, and serves every route without a sign-in. It holds only while
  the server is started with `serve --mock`, listens on `127.0.0.1`, answers only from the cases built
  into the binary, stores nothing, holds no credential and connects to nothing. A mode that serves real
  data or acts for the maintainer is not covered by it.
- No answer carries a GitHub token (the same file) or echoes a phone's push token
  (`contracts/rest-api/domains/notifications.yaml`).

## Logs, errors and telemetry

- Opaque internal IDs may be logged. IP addresses may be, in server logs and audit records.
- A request or user object may be logged only when redacted.
- Never logged: credentials, session and reset tokens, and contact details, email addresses included.
- Every API method that takes an ID assumes it receives an opaque one, so that ID is safe to log.
  Passing an email address, a name or another contact detail as an ID is the caller's error.

## Secrets and releases

- A stored secret is allowed only in a GitHub environment, and only when that environment is protected
  to `main`. There is no exception for tags. The `GITHUB_TOKEN` of a job is not a stored secret.
- A release is the merge of the release pull request `toleo` opens. No tag triggers one.

## Mechanisms to reuse

- **The job that holds the Cloudflare token** uses no actions, restores no cache and installs
  `wrangler` from a lockfile without install scripts. That lockfile has no Dependabot entry, so no
  update of it merges unread (`.github/workflows/image-publish.yml`).
- **A tool of the image** is pinned in `source/image/bom.json` and never installed at run time
  ([ADR 0009](adr/0009-the-image-is-rebuilt-from-its-bill-of-materials.md)).
- **The image holds no credential**: `source/image/smoke.sh` fails on a credential file or a
  credential-shaped environment variable, and on an image that runs as root.
- **An SVG** of the icon holds only the markup `source/brand/tools/svg-allowlist.ts` allows.

## Accepted risks

| Risk | Why it is accepted | Holds as long as |
|---|---|---|
| The owner's own tools (`gt`, `toleo`, `lydite`, agentic-toolkit) run at moving versions in CI | their owner is this repository's owner | the owner stays the same, and every third-party action or download is pinned, but for Node.js, which `actions/setup-node` installs at the newest release of a pinned major version, and the image of the browser suite below |
| Dependabot's patch and minor updates merge unread | a release has been public for a while before it merges | the waiting period in `.github/dependabot.yml` and passing checks stay, and a person reads every major update |
| Such an update to `source/factory` also publishes a new image with nobody reading it | nothing runs the image | no running service uses the image |
| CI runs the web UI's browser suite in Playwright's container image, named by a version tag that its publisher can repoint | the image follows the version in the lockfile, so an update needs nobody; it has no network, credential or runner environment, and can only misreport the suite or forge its pictures. A suite misreported as passing can let an unread update of Dependabot's merge, and a repointed tag takes effect at once, with no waiting period and no change to the lockfile, though the update it lets through has still waited out its own period | the isolation of that step in `.github/workflows/ci-test.yml` stays, and no later step runs anything the image could write |
| Once added, a dependency is trusted in every job, its install scripts included, even where a job publishes or signs | adding a dependency means vetting it | it was vetted when it was added |
| A session may work from issue text that changed after the maintainer read it, and may write issues before its plan is approved | people with write access are trusted with the text | a session reads issues and comments only through the Factory, which withholds what anybody without write access wrote or edited |

## Out of scope

- `spikes/`, except for a secret committed there.

## Judging a finding

1. Does the attacker it needs already hold a trusted position above, without going through a change
   under review? Then it is a correctness bug at most, not a vulnerability.
2. Does untrusted input reach something it can harm, without the handling stated above? Then it is a
   vulnerability.
3. Is its whole harm an accepted risk, under the stated condition? Then it is settled.
4. Is it not covered here? Say so, and judge it on its own.
