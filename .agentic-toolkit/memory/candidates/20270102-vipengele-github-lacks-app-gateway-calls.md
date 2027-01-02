---
about: "go.vipengele.org/github v0.1.0 lacks calls a Factory App gateway needs, and it retries by itself"
saw:
  - source/server/go.mod
---
Read in the module cache copy of `go.vipengele.org/github@v0.1.0` (the only version `go list -m -versions` shows).

- No issue update (title, body, state): `issues.go` has reads only, and no `*_write.go` file writes an issue.
- `app/` has `New`, `Slug` and `Installation(owner, repo, ...)`. It does not list installations or an
  installation's repositories, and exposes no installation account. No exported raw request method.
- It retries: `internal/rest/client.go` `maxAttempts = 3` for reads on 5xx, 408, timeout and lost
  connection; a rate limit is waited out up to a minute, writes included. `WithRateLimitCeiling(0)`
  turns off the waiting only, not the retry of reads.
- Errors it does give: `app.ErrNotInstalled`, `*RateLimitError` (`RetryAt`), `*TokenRejectedError`,
  `*StatusError`. No distinct error for a suspended installation.
- The key is a PEM block as `[]byte` (`app/app.go`, `app/jwt.go`).
