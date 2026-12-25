# Threat model

Read this before writing, reviewing or triaging code that touches access, secrets, personal data,
logging, untrusted input or network exposure. To report a vulnerability, see
[SECURITY.md](../SECURITY.md).

## What this is and where it runs

The repository holds `agtk-factory` (`source/factory`), a command-line tool whose `run` command
executes nothing; a container image, which no running service uses (`source/image`); the REST API
contract between the Factory's server and its clients (`contracts/rest-api`); the JSON Schemas of a
session's `ask` and `finish` (`contracts/session-tools`); and the Factory's icon (`source/brand`).
Outside `spikes/`, which holds throwaway experiments, no code here listens on a network or serves the
API, and credentials are used only in GitHub Actions.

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
- **People with write access to a covered repository**, with the text of its issues, for sessions
  that write to a repository they can write to. They alone can edit an issue that one of them
  opened; whoever opened an issue can edit it too, with or without write access.
- **One Google account**, the one on the API's allowlist, with every route of the API
  ([ADR 0005](adr/0005-people-sign-in-with-google-and-callers-sign-webhooks.md)).

Trust in a party does not extend to the content of a change under review. That is untrusted whoever
wrote it.

## Untrusted input

| Input | Enters at | Before it is used |
|---|---|---|
| The content of a pull request, forks included | `.github/workflows` | never runs where a stored secret is in reach (see [Secrets and releases](#secrets-and-releases)) |
| The text of an issue that somebody wrote or edited without write access to the issue's repository and to the one the session writes to | `startExecution` in `contracts/rest-api/domains/executions.yaml` | a session does not get it: it is checked at the start and again when the Execution gets its slot |
| Titles, branch names, issue and comment text | `.github/workflows` | passed to a script through `env:`, never as an expression inside `run:` |
| Files downloaded into the image | `source/image/Dockerfile` | verified against the SHA-256 in `source/image/bom.json`; the base image and the sandbox shim are pinned by digest |
| Any other tool a workflow downloads | `.github/workflows`, `.github/actions` | pinned to a version, and verified against a checksum or a signature when a script fetches it, unless accepted below |
| A request to the API | `contracts/rest-api` | refused when it holds anything the contract does not define ([ADR 0010](adr/0010-the-rest-api-is-an-openapi-contract.md)) |

## Entry points of the API

The contract defines them, and code that serves them keeps these rules:

- Every route needs a Google ID token whose audience is one of the Factory's own client IDs and whose
  account is on the allowlist (ADR 0005).
- `GET /api/v1/github/callback` is the one exception. A single-use state, issued to the signed-in
  account, protects it (`contracts/rest-api/domains/github-connection.yaml`).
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
| The owner's own tools (`gt`, `toleo`, `lydite`, agentic-toolkit) run at moving versions in CI | their owner is this repository's owner | the owner stays the same, and every third-party action or download is pinned |
| Dependabot's patch and minor updates merge unread | a release has been public for a while before it merges | the waiting period in `.github/dependabot.yml` and passing checks stay, and a person reads every major update |
| Such an update to `source/factory` also publishes a new image with nobody reading it | nothing runs the image | no running service uses the image |
| Once added, a dependency is trusted in every job, its install scripts included, even where a job publishes or signs | adding a dependency means vetting it | it was vetted when it was added |
| A session may work from issue text that changed after the maintainer read it, and may write issues before its plan is approved, since a start carries no hash of the text and nothing enforces the approval | only people with write access can have changed the text | a session gets only text whose authors and editors all have write access to the issue's repository and to the one it writes to, checked at the start and again when it gets its slot |

## Out of scope

- `spikes/`, except for a secret committed there.

## Judging a finding

1. Does the attacker it needs already hold a trusted position above, without going through a change
   under review? Then it is a correctness bug at most, not a vulnerability.
2. Does untrusted input reach something it can harm, without the handling stated above? Then it is a
   vulnerability.
3. Is its whole harm an accepted risk, under the stated condition? Then it is settled.
4. Is it not covered here? Say so, and judge it on its own.
