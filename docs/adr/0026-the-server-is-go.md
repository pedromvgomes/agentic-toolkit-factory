# The server is Go

## Context

[ADR 0011](0011-the-worker-is-layered-and-reusable-code-comes-from-vipengele.md) and
[ADR 0012](0012-the-worker-deploys-from-a-toleo-release.md) describe the server as TypeScript on
Cloudflare Workers.

## Decision

The server is Go: `source/server` is one module with three programs, `api`, `github-sync` and
`sessions`. Its reusable code comes from `go.vipengele.org`, and a missing piece is built there first.

This replaces what ADRs 0011 and 0012 say of TypeScript and Workers. Two of their rules hold:

- **The layers.** A domain of a service lives in `internal/<service>/<domain>/` as the packages
  `controller`, `service`, `repository` and `gateway`, those it needs. No service imports another's
  packages, and a binary links only its own service. CI fails on an import that crosses a layer or a
  service (`depguard`, in `source/server/.golangci.yml`).
- **Only the maintainer starts a deploy.**

ID tokens are checked with `github.com/coreos/go-oidc/v3`, used directly in `source/server`. It is the
one exception to building a missing piece in `vipengele/go` first, and holds until a second program
needs the check.

## Rejected alternatives

**Build the ID token check in `vipengele/go` first.** One program needs it.

## Consequences

- The server has no release and nothing deploys it. Where it is hosted, what a deploy starts from and
  what runs it are [#225](https://github.com/pedromvgomes/agentic-toolkit-factory/issues/225)'s.
- Credentials and resources of the TypeScript server are the maintainer's to retire wherever they exist:
  - the refresh token in `~/.config/agtk-factory/google-refresh-token` (or under `$XDG_CONFIG_HOME`):
    delete the file and revoke its grant in the Google account;
  - `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` and `API_HOST` in the GitHub environment `release`:
    remove them and revoke the token at Cloudflare;
  - a `wrangler login` credential: log out;
  - deployed Workers and D1 databases: delete them.
- What `go-oidc` takes and refetches is an accepted risk of the [threat model](../THREAT_MODEL.md#accepted-risks).
