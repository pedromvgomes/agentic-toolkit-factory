---
name: store-check-refuses-any-exec
kind: gotcha
description: Outside packages/store, any .exec/.prepare/.batch call (RegExp.exec too) fails the store tests, not the Worker's own.
anchors:
  - path: source/server/packages/store/test/checks.ts
    blob: ea1a2f454c96
  - path: source/server/packages/store/test/tables.test.ts
    blob: ea38fcb9fd98
confidence: verified
---

`databaseCalls` (`source/server/packages/store/test/checks.ts:72-80`), run by "only the store calls a
database" (`test/tables.test.ts:42`), matches by method name under `workers/` and `packages/` of
`source/server`. Use `String.match` instead of `RegExp.exec`. It skips `test/`, `node_modules/`, `dist/` and
`.wrangler/` folders (`checks.ts:15`), so `src/` and `scripts/` are covered. `gmake test-api` does not run it;
the failure appears only in `gmake test-store` (`Makefile:437`).
