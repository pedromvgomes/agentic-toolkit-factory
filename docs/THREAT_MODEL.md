# Threat model

Read this before writing, reviewing or triaging code that touches access, secrets, personal data,
logging, untrusted input or network exposure. To report a vulnerability, see
[SECURITY.md](../SECURITY.md).

## What this is and where it runs

The repository holds the server's skeleton (`source/server`), three Go programs, `api`,
`sessions` and `notifications`, that nothing releases or deploys; the Mac app's daemon (`source/app/daemon`), web UI (`source/app/ui`) and shell
(`source/app/shell`) and the script
that installs it (`source/app/install.sh`) and the one that signs its releases
(`source/app/sign_release.sh`); the REST API
contract between the Factory's server and its clients (`contracts/rest-api`); the contracts of the calls
between the server's services (`contracts/sessions-api`, `contracts/notifications-api`); the JSON Schemas of a
session's `ask` and `finish` (`contracts/session-tools`); and the Factory's icon (`source/brand`).

Outside `spikes/`, which holds throwaway experiments, five things listen on a network: the daemon; while a
developer runs `gmake dev-server`, the server's programs on `127.0.0.1` and `[::1]`, on ports 8787, 8789 and 8790; while a
developer runs `gmake dev-app-ui`, Vite's development server on `localhost`, which serves the files of that
project and of `source/brand`; while the browser suite (`gmake test-app-ui-browser`) runs there, on a
developer's machine or in CI, Vite's preview server on `127.0.0.1:4173`, which serves the built page from
`dist/`; and, while the maintainer follows the steps of `gmake build-app-update-try-out`, a file server on
`127.0.0.1:4175`, which serves that build's update. `gmake dev-app-ui` and `gmake test-app-ui-browser` also
start the daemon, on `127.0.0.1:4710` and without a credential. The browser suite also starts mock daemons of its own, on free ports
of `127.0.0.1` and without a credential (`source/app/ui/e2e/daemon.ts`).

The server is designed as three services, `api`, `sessions` and `notifications`, in containers on k3s on
the maintainer's own servers ([ADR 0029](adr/0029-the-server-is-three-services.md),
[ADR 0030](adr/0030-the-services-run-as-containers-on-k3s.md)). That is not built. Which routes the
cluster's ingress and mesh let through is configuration of `vipengele/infra`, and deploying is
[#225](https://github.com/pedromvgomes/agentic-toolkit-factory/issues/225)'s to settle.

The daemon listens on `127.0.0.1` in both of its modes, and nowhere else. In mock mode, `serve --mock`,
it answers from cases built into the binary, whose inbox, stations, notification settings, list of Executions,
dispatch and whether GitHub is said to answer its requests change in memory, reads no setting, stores nothing and connects to nothing.
Without `--mock` it forwards each request of the contract to the server its settings name, as the Google
account that signed in, and connects to Google and that server. While somebody signs in, it also listens
for Google's redirect, on a second free port of `127.0.0.1`. See [The Mac app](#the-mac-app).

Stored credentials are used in GitHub Actions, by the daemon, which keeps a Google refresh token in the
macOS Keychain and reads a client secret from its settings file, and by `agtk-factory-api github check`,
which reads the Factory App's private key from its environment and connects to GitHub. See
[The Factory App](#the-factory-app).

The Mac app is for the maintainer's own machines. It runs the web UI in two webviews, a window and the menu
bar's panel, and the daemon in the
mode of the mock data switch. A release of it also connects to GitHub, to look for updates. The web UI also runs in a browser. There, a stand-in keeps its state in
`localStorage`: whether mock data is on, the appearance, whether it opens at login, and whether
somebody is signed in, which nothing in the page writes. In the app, the shell keeps whether mock data
is on and the appearance in `settings.json`, and "Open at login" is a LaunchAgent. None of these is a
secret. The stand-in and the shell also keep the choice of repositories, a list of repository names for mock
data and one for the real Factory, which are not secret either. In the app, the page also keeps a copy of
the mock data switch in `localStorage`.

The page reads its data and sends its actions through the daemon. On mock data what it shows is made up.
Without it the data is the server's, and nothing shows until somebody has signed in.

The design on Cloudflare containers in ADRs 0002, 0003, 0006, 0008, 0009, 0010 (the image) and 0014 is
dropped: nothing of it is built or planned, so this document does not cover it.

## What we protect

1. The private key of the Factory App
   ([ADR 0019](adr/0019-the-factory-has-one-github-app.md),
   [ADR 0033](adr/0033-the-server-acts-on-github-only-as-the-factory-app.md)): it mints tokens that write
   code and merge pull requests in every repository the App is installed on, covered by the Factory or
   not. With Workflows write it changes `.github/workflows` too, so it chooses what runs in those
   repositories' GitHub Actions.
2. The private key of the automation GitHub App, held in the GitHub environment `gt-bot`: with it
   `.github/workflows/dependabot-auto-merge.yml` merges into the default branch.
3. The release jobs' write tokens (`.github/workflows/toleo.yml`): they tag and publish the
   Mac app.
4. The secret key that signs the Mac app's releases, held in the GitHub environment `release`: what it
   signs, `install.sh` and the app install on the maintainer's Mac.
5. The Google refresh token of the allowed account, which the Mac app's daemon keeps in the Keychain: with
   the Desktop client's secret it mints the ID tokens the API admits.
6. That client secret, which the daemon reads from its `config.yaml`.

## Who is trusted

- **The maintainers of this repository**, with what they merge, release and configure.
- **The operator who runs or configures the software**, with its settings and everything their account
  can already do.
- **The maintainer's own machine, for local development only.** The Factory is a personal project, run by
  one person. While `server.url` is an `http` loopback address, with a client ID no deployed server
  lists, the maintainer trusts the accounts and the software of their laptop not to go after that
  development sign-in. This covers nothing else: with an `https` server, another account of the machine
  is not trusted, and a request to a port of the daemon or of a sign-in is
  [untrusted](#untrusted-input) in every case.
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
| Issue text and comments that somebody without write access to a covered repository wrote or edited | the GitHub issues a session reads | a session is to read them only through the Factory, which checks who wrote and edited them at every read and withholds these (`startExecution` in `contracts/rest-api/domains/executions.yaml`). In [the server as designed](#the-server-as-designed), `api` starts work on an item only with verified text, and the session stops when the text's SHA-256 differs. That text and its SHA-256 cover only the body of the item the session is started for |
| Titles, branch names, issue and comment text | `.github/workflows` | passed to a script through `env:`, never as an expression inside `run:` |
| A tool a workflow downloads | `.github/workflows`, `.github/actions` | pinned to a version, and verified against a checksum or a signature when a script fetches it, unless accepted below |
| GitHub's list of releases, `latest.json` and the archive | `source/app/shell/src/update.rs` | the archive is installed only when the release key signed it for the announced version (see [The Mac app](#the-mac-app)) |
| A request to the API | `contracts/rest-api`, `source/server/internal/api/server.go` | refused when it holds anything the contract does not define ([ADR 0010](adr/0010-the-rest-api-is-an-openapi-contract.md)) or passes a bound of it; the contract bounds every string and array a caller sends in a parameter or a JSON body, but for an `enum` or a `const` (`contracts/rest-api/rules.js`) |
| A request to the daemon's port, from any program on the machine or a web page open in its browser | `source/app/daemon/internal/admission`, for both modes | refused when it carries an `Origin` that `--allow-origin` does not list, when, by `go.vipengele.org/httpserver`, its `Host` is neither `localhost` nor an IP address, and, with `--credential-stdin`, when it lacks the credential. Mock mode (`internal/mock`) also refuses anything the contract does not define, but for its routes under `/daemon/v1/mock/`, which take nothing from a request; without `--mock` (`internal/factory`) the daemon forwards a request under `/api/v1/` with its method, path, query, body and the `Content-Type`, `Accept` and `If-None-Match` headers, and the server checks it |
| The redirect to the daemon's port for a sign-in, from any program on the machine or a web page open in its browser | `go.vipengele.org/oauth`, called by `source/app/daemon/internal/factory/google.go` | it counts only when it carries the random state of this sign-in, and a code is exchanged only with the sign-in's PKCE verifier |
| The server's inbox, whose titles and repository names come from GitHub | `source/app/daemon/internal/notify`, `source/app/shell/src/notifications.rs` | only ever shown as text. Each event is one line of JSON, so no text starts another event. The page a click opens follows from the item's type, never from its text, and the shell opens one only when it matches `^/[a-z-]+$` |
| A message on the signal connection | `source/app/daemon/internal/factory/inbox.go` | its content is discarded: it only makes the daemon read the inbox again |

## Entry points of the API

The contract defines them, and code that serves them keeps these rules:

- Every route needs a Google ID token whose audience is one of the Factory's own client IDs and whose
  account is on the allowlist (ADR 0005).
- `GET /api/v1/github/callback` is an exception. A single-use state, issued to the signed-in
  account, protects it (`contracts/rest-api/domains/github-connection.yaml`).
- The daemon's mock mode is another, and serves every route without a sign-in. It holds only while
  the server is started with `serve --mock`, listens on `127.0.0.1`, answers only from the cases built
  into the binary and what requests change of them in memory, stores nothing, holds no credential but the one its caller must present and connects
  to nothing. A mode that serves real data or acts for the maintainer is not covered by it.
  Without `--mock` the daemon forwards a request only with the signed-in account's ID token, which the
  server checks.
- `/livez` and `/readyz` of the server's programs are the third, and need no token. They answer only `ok`,
  `down` or `unready` in plain text, with no name, version or error of a check.
- `GET /api/v1/inbox/signals` is a WebSocket upgrade that needs the same token. A message on it says
  only that something changed, and the server closes the connection when the token it was opened with
  expires (`contracts/rest-api/domains/inbox.yaml`,
  [ADR 0025](adr/0025-the-server-signals-the-apps-over-a-websocket.md)).
- No answer carries a GitHub token (the same file) or echoes a phone's push token
  (`contracts/rest-api/domains/notifications.yaml`).
- The server acts on GitHub only as the Factory App, with installation tokens, each with only the
  permissions of its use and, but for [listing repositories](#the-factory-app), for one repository. It
  alone holds the App's key, it takes no user token, and no token of the App enters a session
  (ADR 0019, ADR 0033,
  [ADR 0037](adr/0037-listing-an-installations-repositories-takes-a-token-over-all-of-it.md)).

The server in `source/server` serves no data but its version:

- `api` admits one Google account (`internal/api/auth.go`). A request needs a Google ID token that Google
  signed with RS256, from Google's issuer, that has not expired, whose audience is one client ID of
  `APP_GOOGLE_CLIENT_IDS` and no other, whose `email_verified` is the boolean `true` and whose email is
  `APP_ALLOWED_EMAIL`, ignoring the case of ASCII letters only. While a setting is missing or empty, an
  empty element of the list included, every token is a 401 and no key is fetched. A token whose keys cannot
  be fetched is a 401 too. No setting and no request changes where the keys come from. A valid token of
  another account is a 403 on an operation of the contract, and a 404 or 405 on a path or method the
  contract does not declare. Any other token, or none, is a 401. The address is the whole of the account's
  identity, so it must be one Google is authoritative for (an `@gmail.com` address, or one in a Google
  Workspace domain the maintainer controls), and the setting changes before the address or its domain is
  given up.
- `GET /api/v1/version` answers the version and commit the program was built as, `dev` for both when it is
  not a release build, and every other operation that needs a sign-in answers 501. The callback is open and
  answers 501. `/livez` and `/readyz` are open as the exception above says.
- `sessions` and `notifications` answer their probes and every other request with 404
  (`internal/platform/closed`).
- Every program refuses a request that carries an `Origin`, and one whose `Host` is neither `localhost` nor
  an IP address, by `go.vipengele.org/httpserver`. `api` also serves the host name of `APP_ALLOWED_HOST`.
- A program listens on `127.0.0.1` and `[::1]` unless `APP_LISTEN` names other addresses. It exits when
  something else holds one of them, because whatever holds the port an app calls receives the ID token. An
  address of a family the machine lacks is skipped (`internal/platform/serve`).
- `gmake dev-server` and `gmake check-server-github` read `source/server/.dev.vars`, which git ignores, as
  text, never as a script, and give its values to `api` only.

### The Factory App

`source/server/internal/api/github/gateway` reaches GitHub as the App. No route uses it: only
`agtk-factory-api github check` does ([runbook](github-app.md)).

- **Settings** (`internal/api/github.go`). `APP_GITHUB_APP_ID`, `APP_GITHUB_PRIVATE_KEY`, the PEM file of
  the key encoded as base64 so that it is one line of `.dev.vars`, and `APP_GITHUB_ALLOWED_OWNERS`. A
  missing or malformed one is an error that names the setting, never its value.
- **Owners.** An installation whose account, as GitHub reports it, is not in `APP_GITHUB_ALLOWED_OWNERS`,
  compared ignoring the case of ASCII letters only, lists no repository and gets no token. An empty list
  allows nobody. Every operation on a repository checks the account and mints its own token, and refuses
  a repository whose account is not the owner it was named with.
- **Tokens.** Each is for one repository: `issues: read` or `issues: write` for an issue and its labels,
  and for the token operation the permissions its caller names, which are at least one and none past the
  App's. Listing repositories is the exception: its token is over the whole installation, with
  `metadata: read` only, because GitHub lists an installation's repositories to no narrower one
  ([ADR 0037](adr/0037-listing-an-installations-repositories-takes-a-token-over-all-of-it.md)).
- **Queue labels.** Adding labels refuses `agtk:queued` and `agtk:feature-queued`, in any case and with
  any surrounding space. Only the queuing operations apply them, and they remove and add a label the
  issue already carries, so that GitHub names the App as the one who queued. Whether an item may be queued
  is the caller's check.
- **Issues.** An update sets only the title, body, state and state reason, and no comment is read.

### The server as designed

None of this is built ([ADR 0029](adr/0029-the-server-is-three-services.md)). The contract's
`github/*` routes, its callback among them, are not part of the design.

- All three services accept the same Google sign-in on what the apps reach (ADR 0005). The hooks, the MCP
  connector and GitHub's webhook have no such sign-in, and how each is checked is not decided.
- `sessions` listens on two addresses. The public one, which the ingress routes to, needs the sign-in on
  each REST route, serves no `PUT` or `DELETE` of a session, and treats no request as `api`'s, whatever
  headers it carries or lacks. The internal one is never routed by the ingress, the mesh lets only `api`
  reach it, and it serves `contracts/sessions-api/`, the `PUT` and `DELETE` of a session and the two
  `GET`s that `api` reads, with no credential.
- The `PUT` and `DELETE` of a notification and the `POST` that tells apps to read again are internal too:
  the mesh lets only `api` and `sessions` reach them, and they check no credential.
- Only `api` holds the App's key. Narrowing [its tokens](#the-factory-app) is a rule of its code and not a
  property of the App's registration.
- `api` starts only what the maintainer queued or started in the app. A session writes to GitHub as the
  maintainer's account, so the proof of a queuing is that GitHub names the Factory App as the one who
  queued.
- A session reaches GitHub with access of its own
  ([ADR 0031](adr/0031-sessions-are-claude-code-cloud-sessions.md)). The design has no path that withholds
  from it comments, linked issues or other text written without write access. The rule of
  [the untrusted-input table](#untrusted-input) still stands, and how it is met must be decided before
  `sessions` starts a session: the rule to meet is the withholding that `startExecution` describes in
  `contracts/rest-api/domains/executions.yaml`.
- A push to a phone passes through Google.
- Each service keeps its records for 45 days
  ([ADR 0032](adr/0032-records-are-kept-45-days-in-postgresql.md)). A transcript can hold repository
  content, and is capped in size.

## The Mac app

**Who may call its daemon.** The app starts `serve --credential-stdin`, with `--mock` while mock data is
on (`source/app/shell/src/daemon.rs`). Every request then needs `Authorization: Bearer <credential>`,
health probes included. Only a CORS preflight from an allowed origin needs none, and the one origin
the app allows is `tauri://localhost`. A foreign `Origin` or `Host` is refused even with the
credential.

**The credential.** At each start of the daemon the shell makes 32 random bytes, written as 64
hexadecimal digits, and writes them to the daemon's standard input, which it keeps open. The daemon
ends when that input closes. The window's page and the panel's each get the address and the credential from
the shell's `connection` command. The credential ends with its daemon and is never written to a file, a log, an
argument or an environment variable.

The credential does not stop a program that runs as the maintainer and reads the app's memory.

**Without the option.** `serve --mock` alone answers any program on the machine. It is for development
and tests, on made-up data only. Without `--mock` the daemon does not start unless it is given
`--credential-stdin`. `gmake dev-app-ui` and the browser suite start it so, and the page in a
browser calls it without a credential. Each allows one origin, that of the page it serves:
`http://localhost:5173` (`Makefile`) and `http://127.0.0.1:4173` (`source/app/ui/playwright.config.ts`).

**Signing in** (`source/app/daemon/internal/factory`, without `--mock`). The daemon serves its own
routes at `/daemon/v1/session`, behind the same checks as every other request to it: `GET` answers the
state of the sign-in, the account's address when known and why the last one failed, `POST` starts a
sign-in and `DELETE` signs out. No answer holds a token, and the page and the shell never hold one
([ADR 0016](adr/0016-the-mac-apps-daemon-owns-the-sign-in.md)).

The daemon signs in through a Google Desktop client, with PKCE and a random state, and opens the
authorization URL with `/usr/bin/osascript`. The URL, the state and the PKCE challenge in it, goes on
that command's standard input and never as an argument, which every account of the machine could read in
the process list. The daemon's callback counts a request only when it holds that state. The daemon keeps a sign-in only when the server's `/api/v1/version` takes its ID token, and ends it when
the server answers that the account is not allowed.

The ID token goes to the origin of `server.url` only, which is `https`, or `http` on a loopback address
(`ParseOrigin` in `internal/factory/server.go`). The app's credential is never sent on. With `http` on a
loopback address, which is for local development, whatever process holds that port is taken for the server,
which is an [accepted risk](#accepted-risks) ([runbook](google-sign-in.md)).

**The signal connection** (`internal/factory/inbox.go`). While somebody is signed in, the daemon holds a
WebSocket to `/api/v1/inbox/signals` of the server, with the window closed too, and reads the inbox and the
notification settings at each message. The ID token goes to the origin of `server.url` only, and neither
the connection nor these reads follow a redirect. The connection closes when the sign-in ends or changes.
When Google refuses to renew because the grant has ended, the daemon signs out, and when the server
answers the connection or a read with a 403 of code `forbidden`, it forgets the sign-in and revokes the
grant.

**What the daemon stores.** The refresh token is a Keychain item that the daemon reads and writes through
`/usr/bin/security`, the secret on standard input and never as an argument
([ADR 0022](adr/0022-the-mac-app-keeps-the-sign-in-through-usr-bin-security.md)). Signing out deletes the
item and revokes the grant at Google. Beside `config.yaml`, `notifications.json` keeps the id of each
inbox item the daemon has handled and what became of it, with mode 0600 and no title or repository name.
The daemon deletes it when the sign-in ends. The client secret is in `config.yaml`, in
`agtk-factory-app-daemon` in the maintainer's configuration folder, which the maintainer makes with mode
0600 ([runbook](google-sign-in.md)); the daemon does not check the mode. A message about that file names
its path and keys, never a value.

**Where an item's text goes** (`internal/notify`). For a new item, the daemon writes its id, type label,
title and repository, with the number of its issue or pull request, on its standard output, which the shell
reads. The shell hands them to macOS as a notification, which macOS keeps and shows as the maintainer's
settings for the app say. A title of a private repository is so readable by whoever sees the screen.
Signing out and changing the mock data switch remove the app's notifications. The panel shows the inbox's
titles and repository names, and those of the running and queued Executions, as text, when the maintainer
opens it from the menu bar. It shows as text too the words and option labels of a session's choice question
and, in a dialog, the title of the item or pull request and what the merge gate says of it. Its Activity tab
shows as text the events' titles, repository names, numbers of issues and pull requests, and the reason an
Execution stopped.

**What the panel does** (`source/app/ui/src/panel/`). It acts on the Factory through the daemon. With one
press it answers a session's choice question, sends a pull request for fixes, and pauses or resumes
dispatch. After a dialog it merges a pull request, queues an item, queues it again or allows it more review
passes, and stops an Execution. A merge and a queuing dialog read what they act on once. A merge sends the head commit of the
inbox's entry, and nothing when the read has another, and a queuing sends the body hash of that read, so a
server refuses a merge or a queuing of what has changed since (`contracts/rest-api`). Queuing vouches for the item's body, which the panel does not show: the dialog says
so and links to the item on GitHub, and this is an [accepted risk](#accepted-risks). The dialog guards
against a mistaken press and is no check of who asks. The server in `source/server` answers each of these
requests with 501.

**The mock's data** (`internal/mock`). `POST /daemon/v1/mock/arrival` and
`POST /daemon/v1/mock/settlement` add and remove a made-up item and its work at the stations,
`/clearance` removes every item and the work that is not running, `/outage` and `/recovery` change
whether GitHub is said to answer, and `/reset` puts the built-in data back. They take nothing from the
request. Only mock mode serves them, behind the same checks as its other routes.

**What the pages may do** (`source/app/shell/tauri.conf.json`, `capabilities/`, held by the tests in
`src/main.rs`). The window shows `index.html` (`capabilities/main.json`) and the menu bar's panel
`panel.html` (`capabilities/panel.json`), both from the app's own files.

- The window's page calls the app's commands, but for `open_screen` and `hide_panel`, and moves the window.
- The panel's page calls `connection`, `read_state`, `open_github`, `open_screen` and `hide_panel`, and no
  other command. It holds the daemon's credential as the window's page does, and the credential admits
  every route of the daemon, so its shorter list of commands does not narrow what it can ask the daemon.
- Neither has a shell, file or network permission of Tauri.
- `open_screen` shows the window, at the route given only when it matches `^/[a-z-]+$`
  (`source/app/shell/src/notifications.rs`).
- `set_repositories` keeps the list of names it is given in `settings.json`, for the one mode the call names.
- `open_github` hands an address, which comes from an answer of the API, to `/usr/bin/open` as one argument, so
  that the maintainer's browser opens it. It refuses an address that does not start with
  `https://github.com/`, and on mock data it opens nothing (`source/app/shell/src/github.rs`).
- The policy of both allows their own files, `data:` images, Tauri's own channel and `http://127.0.0.1:*`.
  Inline styles are allowed, because the components write them while the page runs. Inline scripts are
  not.
- The web inspector, of either, is only in a build made with `APP_INSPECTOR=1`.

**Signature.** The app is signed ad hoc, with no Apple Developer membership and no notarization
([ADR 0017](adr/0017-the-mac-app-is-a-tauri-shell-installed-by-script.md)), so that signature does not
say who built it. The release key's signature does, as the next paragraphs say.

**Installing with the script** (`source/app/install.sh`). The maintainer runs the script from `main` as
themself, with no token. It reads this repository's releases from GitHub's API and downloads the highest
`source/app/vX.Y.Z` over HTTPS, or takes a build from a folder they name. macOS does not quarantine what
`curl` downloads. Before it asks an open app to quit and replaces it, the script checks:

- for a release, that the installed app's version is not higher than the release's. It checks this
  before it downloads the release. It installs an equal version again, and replaces an app whose
  version it cannot read
- for a release, that `checksums.txt.minisig` is the release key's signature of `checksums.txt`, and
  that the comment signed with it is the tag of the version being installed
- the archive's SHA-256 against `checksums.txt`
- `codesign --verify --deep --strict` on the unpacked `Factory.app`

The script holds the public key. It verifies with minisign 0.12, which it downloads and runs only when
the archive has the SHA-256 the script pins. While the script holds no public key, it installs no
release. A build in a folder needs no signature: the maintainer names the folder.

**Updating from inside the app** (`source/app/shell/src/update.rs`). A build with a release version
looks at start and every six hours, and when asked. It connects to GitHub over HTTPS without a token: it
lists the releases through `api.github.com`, reads the `latest.json` of the highest `source/app/vX.Y.Z`
when that is higher than its own version, and downloads the archive only when the maintainer clicks.
`latest.json` is not signed: it names the version and the signature. The archive's address is the one
GitHub's API lists for that release, not the one in `latest.json`, because the updater sends a request
there before it verifies the signature. The app installs the archive only when the version is higher
than its own, the signature verifies with `plugins.updater.pubkey` of `tauri.conf.json`, and the comment
signed with it names that version (`requireSignedVersion`). So a signed older build is refused under a
higher version. That key is a second copy of the one in `install.sh`, and a test holds them equal.

The updater runs no `codesign --verify` on what it installs. When the account cannot write to where the
app is, macOS asks for an administrator's password, and the updater moves the new app into place with
administrator privileges. The page has no permission of the updater: it calls the app's commands, which
install only what the app found.

`gmake build-app-update-try-out` builds apps that take a throwaway key and an update over HTTP from
`127.0.0.1`, and install it with no click. `gmake build-app` builds none of this.

**What is trusted.** A release downloaded from this repository whose signature verifies is trusted. The
secret key reaches a job only through the environment `release`, which is limited to `main`, and `main`
changes only through a pull request whose required checks pass. No approval of that pull request is
required.

Dependabot's updates are trusted too, in a signed release included: a new release of a dependency waits
seven days (`cooldown` in `.github/dependabot.yml`) before an update is opened for it, which is time for
a bad one to be found and withdrawn.

So whoever can publish a release here, but has neither the secret key nor a way to change `main`, cannot
get a build of their own installed by the script or the app, nor an old build under a higher version.
Whoever can change `main` can change the script, the app, the public key in each and the release build. What the signature leaves open is
under [Accepted risks](#accepted-risks).

## Logs, errors and telemetry

- Opaque internal IDs may be logged. IP addresses may be, in server logs and audit records.
- A request or user object may be logged only when redacted.
- Never logged: credentials, session and reset tokens, and contact details, email addresses included.
- No error or log of the Factory App's gateway carries a token, a key or a JWT, and its requests are
  logged through `serve.NewLogger`. `agtk-factory-api github check` prints its issue's title and body and
  a token's expiry, never the token.
- No error of the daemon repeats the line it reads as its credential, and the shell's `Connection` has
  no `Debug`, so no log or panic shows it.
- The HTTP server of the server's programs logs each request's method, path, query, status and duration
  (`go.vipengele.org/httpserver`). The query is redacted, since the GitHub callback's holds a code
  (`serve.NewLogger`, `source/server/internal/platform/serve`).
- `api` logs which check refused a token (`token`, `audience`, `email-unverified` or `email-not-allowed`),
  or `keys-unavailable` when Google's keys could not be fetched to check it, never the token, the email or
  the library's error, which can quote the token's claims. The IDs of its principals are constants that
  name no account.
- Every API method that takes an ID assumes it receives an opaque one, so that ID is safe to log.
  Passing an email address, a name or another contact detail as an ID is the caller's error.

## Secrets and releases

- A stored secret that GitHub Actions uses is allowed only in a GitHub environment, and only when
  that environment is protected to `main`. There is no exception for tags. The `GITHUB_TOKEN` of a
  job is not a stored secret.
- The server's secrets, the Factory App's private key among them, are never in the
  repository, a log or a build, and each program is given only what it needs: `api` has the sign-in's
  and the App's settings, the others nothing. Locally they are in `source/server/.dev.vars`, which the
  runbooks ([sign-in](google-sign-in.md), [Factory App](github-app.md)) make with mode 0600 before a secret
  goes in it; nothing checks the mode. The App's key is there only for `github check`, and the
  [runbook](github-app.md#6-removing-the-key) removes it afterwards. Where a deployed server keeps them is
  #225's to settle.
- Nothing deploys the server. Only the maintainer starts a deploy
  ([ADR 0028](adr/0028-the-server-is-go.md)).
- A release is the merge of the release pull request `toleo` opens. No tag triggers one.
- The release build (`.github/workflows/toleo-build.yml`), which pull requests run too, gets no secret,
  and its token reads the repository's content only. It builds without caches.
- The key that signs the Mac app's releases is the secret `MINISIGN_KEY` of the environment `release`,
  which is protected to `main`. It has no password. Only the sign step of
  `.github/workflows/toleo-ship.yml` reads it, and `source/app/sign_release.sh`, which that step runs,
  removes the file it writes it to. The job signs the `checksums.txt` and the archive that the same run
  built, not the ones on the draft Release, which any job with `contents` write can replace. Nothing is
  signed when the archive is not the one that `checksums.txt` lists.

## Mechanisms to reuse

- **A caller's credential** on a loopback server is checked by `BearerTokenFunc` of
  `go.vipengele.org/httpserver`, with no route left open (`source/app/daemon/internal/factory/server.go`). The
  `Host` and `Origin` checks both modes share are in `source/app/daemon/internal/admission`.
- **A request to a program of the server** that serves the contract is matched, authenticated, authorised
  and checked by `go.vipengele.org/httpserver` and its `openapi` module (`source/server/internal/api/server.go`).
- **A Google ID token** is checked by `googleSignIn` (`source/server/internal/api/auth.go`), over the
  verifier of `github.com/coreos/go-oidc/v3`.
- **A call to GitHub** goes through the gateway that `api.GitHubApp` builds
  (`source/server/internal/api/github.go`).
- **A log that can hold a request's query** is made by `serve.NewLogger`
  (`source/server/internal/platform/serve`).
- **An SVG** of the icon holds only the markup `source/brand/tools/svg-allowlist.ts` allows.

## Accepted risks

| Risk | Why it is accepted | Holds as long as |
|---|---|---|
| Every program that runs as the maintainer can read the Mac app's refresh token through `/usr/bin/security`, without a prompt, and with it and the client secret of `config.yaml` call the Factory as them until the grant is revoked | the app is signed ad hoc and updates itself, so a Keychain item tied to the daemon's build would ask the maintainer to allow the read after every update ([ADR 0022](adr/0022-the-mac-app-keeps-the-sign-in-through-usr-bin-security.md)) | the app is signed with no Apple team, and the Mac is the maintainer's own |
| `api` checks tokens with `go-oidc`, which keeps Google's keys until a token names one it does not hold, so a key Google withdraws still verifies until then or a restart. Any token no cached key verifies makes it ask Google again, concurrent ones sharing one request, so whoever reaches `api` can make it do so. It takes a token up to five minutes before its not-before time | it is how the library behaves, and the maintainer takes that over a check of the repository's own ([ADR 0028](adr/0028-the-server-is-go.md)) | the token check is `go-oidc`'s, with the checks of `source/server/internal/api/auth.go` on top, `api` listens on loopback addresses only and nothing deploys it; [#225](https://github.com/pedromvgomes/agentic-toolkit-factory/issues/225) is to decide it again for a deployed server |
| With an `http` loopback `server.url`, whatever process holds the port while `dev-server` is not running, another account's included, is taken for the server: it receives the maintainer's ID token, with their email address, and can replay it until it expires; it reads what the app sends; what it answers is what the app shows; and by answering that the account is not allowed it signs the app out and revokes the grant | it is for local development, on a machine the maintainer [trusts](#who-is-trusted); local development has no TLS, and over plain `http` the daemon cannot tell who holds the port | a loopback `server.url` is used only for local development, with a client ID no deployed server lists |
| The owner's own tools (`gt`, `toleo`, `lydite`, agentic-toolkit) run at moving versions in CI | their owner is this repository's owner | the owner stays the same, and every third-party action or download is pinned, but for Node.js, which `actions/setup-node` installs at the newest release of a pinned major version, the image of the browser suite below and Tauri's Linux packages below |
| Dependabot's patch and minor updates merge unread | Dependabot's updates are trusted: a release has been public for seven days before an update is opened for it, which is time for a bad one to be found and withdrawn | the waiting period in `.github/dependabot.yml` and passing checks stay, and a person reads every major update |
| CI runs the web UI's browser suite in Playwright's container image, named by a version tag that its publisher can repoint | the image follows the version in `package.json`, so an update needs nobody; it has no network, credential or runner environment, and can only misreport the suite or forge its pictures. A suite misreported as passing can let an unread update of Dependabot's merge, and a repointed tag takes effect at once, with no waiting period and no change to the repository, though the update it lets through has still waited out its own period | the isolation of that step in `.github/workflows/ci-test.yml` stays, and no later step runs anything the image could write |
| CI installs Tauri's Linux packages from Ubuntu's archive at the version it serves | apt verifies the archive's signature, exact versions of these packages and all they depend on would have to be kept up by hand, and the app a person installs is built in the macOS job, which installs none of them. lydite's setup installs them too, in a workflow whose caller grants it `statuses`, `id-token` and `pull-requests` write. The caller of lydite's baseline workflow, which measures `main`, grants it `contents` write. A bad package could reach each of those, the repository and its releases included, wherever the setup runs in the job that holds it. A release it publishes lacks the release key's signature, so `install.sh` and the app refuse it: it reaches the maintainer's Mac only through a change to `main` | they come only from the distribution's own signed archive, and nothing built in a job that installs them is released or installed by a person |
| The key of the one GitHub App can write code and merge in every repository the App is installed on and, with Workflows write, choose what runs in their GitHub Actions, and that a token is narrowed to one repository (except the `metadata: read` one that lists repositories) and its use is a rule of the server's code | one App is simpler to run than two, for one person's own repositories ([ADR 0019](adr/0019-the-factory-has-one-github-app.md)), and the alternative, the App's user token, carries all of the maintainer's rights and cannot be narrowed ([ADR 0033](adr/0033-the-server-acts-on-github-only-as-the-factory-app.md)) | the server alone holds the key, narrows each token it takes, and no token enters a session |
| The internal routes of `sessions` and `notifications` check no credential. Whatever the mesh or the ingress lets through to them can add a session, which runs instructions of the caller's choosing on the maintainer's subscription with that session's access to GitHub, remove one that has not started, read sessions with their questions and results, and send or settle notifications | the mesh already restricts who calls, and a credential of the services' own is a secret to issue, keep and rotate ([ADR 0029](adr/0029-the-server-is-three-services.md)). The services are to authenticate each other with OAuth2 JWT bearer tokens from pod identity | the ingress routes no internal route and never the internal address of `sessions`, the mesh admits only `api` to that address and only `api` and `sessions` to the internal routes of `notifications`, and the cluster is the maintainer's own |
| The text of a push, an item's title and `itemId` among it, a private repository's included, passes through Google; the `itemId` holds the repository's owner and name | Google delivers the push to the phone ([ADR 0035](adr/0035-the-apps-hold-two-websockets-and-notifications-delivers.md)) | a push carries no more than the notification's own fields |
| A dependency or tool that turns hostile in the release run, a Dependabot update that merged unread included, gets its build signed, and `install.sh` and the app install it. The app offers it at its next check and installs it on one click, without the `codesign` check `install.sh` runs | the signature says that the release run of `main` built the files, not that the build was honest, and a verified release from this repository is trusted | the key stays in the environment `release`, limited to `main`; the app's build job holds no secret and uses no cache; its actions and downloads stay pinned, but for Node.js, which `actions/setup-node` installs at the newest release of a pinned major version; the conditions on Dependabot's updates above hold |
| When the app's updater cannot move the new app into place, macOS asks for an administrator's password, and the app is moved with administrator privileges from a folder the account can write, where a program of the account could exchange it and so have its own app placed in a folder the account cannot write, which other accounts run. An app installed this way can also stay owned by the account, so a program of the account can change it later | it is how Tauri's updater behaves, and using it takes a hostile program already running as the account and a person typing an administrator's password | the app installs through `tauri-plugin-updater`, and the signature is verified before anything is unpacked |
| Whoever can delete releases, or turn one into a draft, can make the script install an older release on a Mac without the app, or with one whose version the script cannot read. They can also withhold an update: the script then installs the version a Mac already has again and does not say that a newer one existed, and the app says that it found no newer version | it is a release this repository signed, and a verified release is trusted | the script refuses a release older than the installed app, and the key stays in the environment `release`, limited to `main` |
| Once added, a dependency is trusted in every job, its install scripts included, even where a job publishes or signs | adding a dependency means vetting it | it was vetted when it was added |
| A session may work from issue text that changed after the maintainer read it, and may write issues before its plan is approved | people with write access are trusted with the text | a session reads issues and comments only through the Factory, which withholds what anybody without write access wrote or edited |
| The menu bar panel queues an item without showing its body, so the maintainer can vouch for text they have not read, which a session then works from | the dialog before it says that queuing vouches for a body the panel does not show, and links to the item, where the body can be read first | the dialog says so, links to the item and sends the hash of the body it read, and a session reads only what people with write access wrote or edited |
| The Mac app's notifications show an inbox item's title and `owner/repo#N`, a private repository's included, so whoever sees the screen, or the lock screen where macOS shows previews there, reads them | a notification that does not say what waits is of little use, and macOS's preview setting decides what the lock screen shows | the Mac is the maintainer's own |

## Out of scope

- `spikes/`, except for a secret committed there.

## Judging a finding

1. Does the attacker it needs already hold a trusted position above, without going through a change
   under review? Then it is a correctness bug at most, not a vulnerability.
2. Does untrusted input reach something it can harm, without the handling stated above? Then it is a
   vulnerability.
3. Is its whole harm an accepted risk, under the stated condition? Then it is settled.
4. Is it not covered here? Say so, and judge it on its own.
