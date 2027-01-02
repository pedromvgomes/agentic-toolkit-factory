---
name: vipengele-github-lacks-app-gateway-calls
kind: gotcha
description: go.vipengele.org/github v0.1.0 cannot update issues or list installations, exposes no raw request, and retries reads by itself.
anchors:
  - path: source/server/go.mod
    blob: e1b9cf35d51b
confidence: suspect
---

Reported from the module cache copy of `go.vipengele.org/github@v0.1.0`, not checked during
curation. The library was not in `source/server/go.mod` at curation time.

- No issue update (title, body, state): `issues.go` has reads only, and no `*_write.go` writes an issue.
- `app/app.go` offers `New`, `Slug` and `Installation(owner, repo, ...)`. No listing of installations
  or their repositories, no installation account, no exported raw request method.
- `internal/rest/client.go` retries reads (`maxAttempts = 3`) on 5xx, 408, timeout and lost
  connection; a rate limit is waited out up to a minute, writes included.
  `WithRateLimitCeiling(0)` turns off the waiting only, not the retry.
- Errors: `app.ErrNotInstalled`, `*RateLimitError` (`RetryAt`), `*TokenRejectedError`,
  `*StatusError`. None specific to a suspended installation.
- The app key is a PEM block as `[]byte` (`app/app.go`, `app/jwt.go`).
