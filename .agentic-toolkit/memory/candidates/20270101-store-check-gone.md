---
about: "the store check that refuses any exec call is gone with the TypeScript server"
saw:
  - source/server/go.mod
targets: store-check-refuses-any-exec
verdict: now-false
---

`git ls-files source/server` lists only a Go module. `source/server/packages/store` does not exist and the
Makefile has no `test-store` target.
