---
about: "What the repo records for the Android client, and what limits a client other than the Mac app using the mock daemon"
saw:
  - "source/app/daemon/internal/command/serve/serve.go"
  - "source/app/daemon/internal/mock/server.go"
  - "contracts/rest-api/domains/notifications.yaml"
  - "docs/adr/0010-the-rest-api-is-an-openapi-contract.md"
---

No ADR decides the Android app's technology, place in the repo, build or signing. ADR 0010 and 0015 name
it as a client of the contract, and notifications.yaml has `platform: [android]` push registration.
Issue #95 (body, "Decisions") says it is a second app made for a phone, Material 3 Expressive in structure
with the Mac's look; issue #96 leaves native against web shell open.

`serve --mock` runs on its own (`gmake dev-app-ui` starts it beside a browser). It binds 127.0.0.1 only
(serve.go, `net.JoinHostPort`), with no flag for another address, so a physical phone needs a tunnel.
Without `--credential-stdin` it asks for no credential (server.go `New`). A request with no Origin header
is served; a Host that is neither localhost nor an IP is refused (threat model, "Untrusted input").
The threat model covers the no-sign-in mock only while it listens on 127.0.0.1.
