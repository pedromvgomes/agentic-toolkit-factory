---
about: "the contract's examples and the daemon's mock cases are separate data that no test holds equal"
saw:
  - "implementing the summary's stations"
---

A change to an example under `contracts/rest-api/domains/` does not change what the mock daemon
serves, and the two can differ (`deferredFindings.amber` in the summary does). The mock serves
`source/app/daemon/internal/mock/cases/`; its tests (`source/app/daemon/internal/mock/cases_test.go`)
check the cases against the contract's schemas and against each other, not against the examples.
