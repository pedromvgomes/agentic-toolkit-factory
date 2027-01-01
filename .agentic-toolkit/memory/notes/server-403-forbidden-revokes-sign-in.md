---
name: server-403-forbidden-revokes-sign-in
kind: invariant
description: "The server must answer 403 code \"forbidden\" only for a disallowed account: the Mac daemon then revokes the Google grant."
anchors:
  - path: source/app/daemon/internal/factory/server.go
    blob: f822c6680bf3
  - path: source/app/daemon/internal/factory/inbox.go
    blob: feb1f0753dc7
  - path: source/app/daemon/internal/factory/google.go
    blob: 9096474b1803
confidence: verified
---

`notAllowed` tests only status 403 and code `forbidden` (`source/app/daemon/internal/factory/server.go:252-258`).
On it, forwarded requests (`server.go:230-231`) and the inbox reads and signal connection
(`inbox.go:130-131`, `:277-278`) call `SignIn.Forget`, which ends the sign-in and revokes the grant
(`google.go:406-417`). So a per-resource refusal must never use that pair. A 401 at sign-in instead shows
"did not accept" (`google.go:542-543`).
