---
name: mock-case-tie-first-read-wins
kind: gotcha
description: The fitting mock case naming the most parameters answers and a tie goes to the first read, so two filters need a case naming both.
anchors:
  - path: source/app/daemon/internal/mock/cases/pull-requests.yaml
    blob: 8519203362d7
  - path: source/app/daemon/go.mod
    blob: 58322ebce835
confidence: suspect
---

A mock case fits when the request holds every value the case names, and the fitting case with the most
parameters answers. On a tie the case read first answers, so a `state` case and a `repository` case need a
third naming both, or one filter is silently ignored
(`source/app/daemon/internal/mock/cases/pull-requests.yaml`). A list such as `state: [ready, held]` counts
as one value and must match the whole list, in any order. A case cannot say a parameter is absent.

The matching is done by `go.vipengele.org/httpserver/openapi` (version in `source/app/daemon/go.mod:14`).
Its `mock.go` (`specificity`, `fits`) was read at v0.1.0 and not re-checked at the version now pinned.
