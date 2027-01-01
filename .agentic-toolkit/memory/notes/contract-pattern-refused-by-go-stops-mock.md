---
name: contract-pattern-refused-by-go-stops-mock
kind: gotcha
description: A contract pattern that Go's RE2 refuses (such as a backreference) passes npm test and stops the whole mock server.
anchors:
  - path: contracts/rest-api/rules.js
    blob: 265ed644faad
  - path: source/app/daemon/internal/mock/server.go
    blob: 7265264fa9b4
confidence: suspect
---

The lint rule `contract/patterns-are-portable` reports only lookaheads and lookbehinds
(`contracts/rest-api/rules.js:223-229`), so a backreference passes `npm test`. The daemon builds its mock
with `openapi.New(restapi.Document)` (`source/app/daemon/internal/mock/server.go`, `Server`). That the
library compiles every `pattern` there, and that one refusal fails the whole server rather than one route,
was not checked against the library's source.
