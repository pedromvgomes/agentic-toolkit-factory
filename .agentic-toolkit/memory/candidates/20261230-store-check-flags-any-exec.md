---
about: "the check that only the store calls a database also flags RegExp.exec in the server workspace"
saw:
  - source/server/packages/store/test/checks.ts
---

`databaseCalls` in `source/server/packages/store/test/checks.ts`, run by the test "only the store calls a
database" in `source/server/packages/store/test/tables.test.ts`, reads the sources under `workers/` and
`packages/` of the server workspace and reports any call named `exec` outside `packages/store`, a `RegExp.exec`
included. It skips every `test/`, `node_modules/`, `dist/` and `.wrangler/` folder, so it covers `src/` and
`scripts/`, a test file beside a script among them, but not a Worker's `test/` folder. Code it covers matches a
pattern with `String.match`. `gmake test-api` does not run this check, so a violation fails only in
`gmake test-store`.
