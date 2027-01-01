---
about: "go-oidc Verify does not let a caller tell a failed key fetch from a bad signature"
saw: ["source/server/internal/api/auth.go"]
---

The verifier keeps the key set's error as text only. `googleKeySet` in
`source/server/internal/api/auth.go` wraps `oidc.RemoteKeySet` and marks the request when the error
wraps a cause, which the remote key set does for a fetch, so the log can say `keys-unavailable`.
