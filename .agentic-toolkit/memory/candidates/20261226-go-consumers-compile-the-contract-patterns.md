---
about: "A pattern of the contract that Go's regexp refuses stops the daemon from starting"
saw:
  - "contracts/rest-api/rules.js"
  - "source/app/daemon/internal/mock/server.go"
---

`openapi.New(restapi.Document)` in `source/app/daemon/internal/mock/server.go` compiles every `pattern`
of the contract with Go's `regexp`, which is RE2, so one pattern it refuses fails the whole server and
not one route. The lint rule `contract/patterns-compile-in-go` in `contracts/rest-api/rules.js` reports
lookaheads and lookbehinds only: a backreference passes `npm test` and fails in the daemon's tests.
