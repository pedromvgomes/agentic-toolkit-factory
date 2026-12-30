---
about: "the check that only the store calls a database also flags RegExp.exec in the server workspace"
saw:
  - source/server/packages/store/test/checks.ts
---

`databaseCalls` in `source/server/packages/store/test/checks.ts`, run by the test "only the store calls a
database" in `source/server/packages/store/test/tables.test.ts`, reads the whole server workspace and reports
any call named `exec` outside the store, a `RegExp.exec` in a Worker's tests or scripts included. It failed on
`source/server/workers/api/scripts/google-id-token.test.ts` until that used `String.match`. `gmake test-api`
passes all the same, so the failure shows only in `gmake test-store`.
