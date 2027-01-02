---
name: mock-outage-reaches-only-some-reads
kind: gotcha
description: A mock outage changes the inbox, summary and repositories only; backlog, deferred findings and pull requests still say GitHub is reachable.
anchors:
  - path: source/app/daemon/internal/mock/state.go
    blob: 9dafbfa1a2a6
confidence: verified
---

Only `getInbox` (`source/app/daemon/internal/mock/state.go:367`), `getSummary` (`state.go:317`) and
`listRepositories` (`state.go:319`) follow the mock's unreachable state. `listRepositories` also
answers 503 `github_unreachable` for `covered=false` (`state.go:479-483`). `getBacklog`,
`listDeferredFindings` and `listPullRequests` are only wrapped in `replaceElsewhere`
(`state.go:320-321`), so an outage does not change them.

The web UI takes reachability from the inbox (`source/app/ui/src/window/last-read.ts:9`,
`source/app/ui/src/screens/floor/floor.tsx:72`).
