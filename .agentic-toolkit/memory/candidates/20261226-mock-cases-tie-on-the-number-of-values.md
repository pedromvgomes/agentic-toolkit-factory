---
about: "Which mock case answers a request that several cases of the daemon fit"
saw:
  - "source/app/daemon/internal/mock/cases/pull-requests.yaml"
  - "go.vipengele.org/httpserver/openapi@v0.1.0 mock.go, specificity and fits"
---

A case fits when the request holds every value the case names, and the fitting case that names the most
parameters answers. On a tie the case read first answers, so a case for `state` and a case for
`repository` need a third that names both, or a request with both is answered with one filter ignored
(`source/app/daemon/internal/mock/cases/pull-requests.yaml` has one for each such pair). A list such as
`state: [ready, held]` counts as one value and has to match the whole list, in any order. A case cannot
say that a parameter is absent.
