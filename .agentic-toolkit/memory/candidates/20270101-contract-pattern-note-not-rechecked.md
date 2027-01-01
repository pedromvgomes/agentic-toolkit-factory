---
about: "the note on a contract pattern that Go refuses was not re-checked"
saw:
  - source/app/daemon/internal/mock/server.go
targets: contract-pattern-refused-by-go-stops-mock
verdict: unchecked
---

The note is stale because `source/app/daemon/internal/mock/server.go` moved. The task that read it
was a survey of the server and its contracts and did not open the mock server or the library that
compiles the patterns.
