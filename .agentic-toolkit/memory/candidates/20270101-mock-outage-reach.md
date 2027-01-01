---
about: "Which mock daemon answers a mock outage changes"
saw:
  - "the inbox, summary and repositories follow an outage; backlog, deferred findings and pull requests do not"
---
In `source/app/daemon/internal/mock/state.go`, `m.reading`/`m.reaching` wrap only `getInbox`, `getSummary` and
`listRepositories` (which answers 503 for `covered=false`). `getBacklog`, `listDeferredFindings` and
`listPullRequests` keep `github.reachable: true`. The web UI reads reachability from the inbox alone.
