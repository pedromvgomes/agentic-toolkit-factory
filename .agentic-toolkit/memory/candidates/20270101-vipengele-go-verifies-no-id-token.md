---
about: "No released vipengele/go module probed verifies a Google ID token, so a Go server has no counterpart of ts-core-auth's verifier"
saw:
  - "source/server/workers/api/src/auth.ts"
  - "source/app/daemon/go.mod"
---

`go.vipengele.org/oauth@v0.1.0` says in `doc.go` that ID tokens are not verified.
`go mod download go.vipengele.org/{auth,jwt,oidc,idtoken,googleauth}@latest` answers 404 for each, and
`httpserver@v0.4.1` has only the `Authenticator` interface and a static `BearerToken`. Checked 2027-01-01;
not every possible module name was probed.
