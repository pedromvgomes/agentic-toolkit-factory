---
about: "Any 403 with code \"forbidden\" from the server makes the Mac daemon forget the sign-in and revoke the Google grant"
saw:
  - "source/app/daemon/internal/factory/server.go"
  - "source/app/daemon/internal/factory/google.go"
---

`notAllowed` in `internal/factory/server.go` tests only status 403 and code `forbidden`; `forwarder.serve`
then calls `SignIn.Forget`, which revokes the grant (`Google.Forget`). So a server answers that pair only for
a verified token of another account, never for a per-resource refusal. A 401 at sign-in shows "did not accept"
instead (`Google.check`).
