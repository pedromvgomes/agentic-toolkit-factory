---
name: contract-examples-do-not-drive-mock
kind: gotcha
description: Changing a contract example does not change what the mock daemon serves; examples and mock cases are separate data.
anchors:
  - path: source/app/daemon/internal/mock/cases_test.go
    blob: 76ac6452ba1a
  - path: source/app/daemon/internal/mock/server.go
    blob: 7265264fa9b4
confidence: verified
---

The mock serves the embedded `source/app/daemon/internal/mock/cases/` (`mock/server.go`, `Cases`), not the
examples under `contracts/rest-api/domains/`. The two differ: summary examples have
`deferredFindings.amber` 20 and 9 (`contracts/rest-api/domains/summary.yaml:33`, `:163`), the cases 7 and 5
(`mock/cases/summary.yaml:35`, `:265`). `mock/cases_test.go:658` states they are two datasets; only a
narrow check there reads the examples, and nothing holds the data equal.
