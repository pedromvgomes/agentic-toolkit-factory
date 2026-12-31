---
about: "The mock daemon serves the inbox signal WebSocket from a mux in front of the contract's handler"
saw:
  - "source/app/daemon/internal/mock/routes.go"
---

The `openapi` module of go.vipengele.org/httpserver gives a handler no way to take over the connection, so
`GET /api/v1/inbox/signals` is served by a mux in front of the contract's API and the contract's request
validation does not run on it (`source/app/daemon/internal/mock/routes.go`, `front`). The server's 30 s write
timeout does not cut the socket, because net/http clears a hijacked connection's deadlines (`serveSignals`,
same file).
