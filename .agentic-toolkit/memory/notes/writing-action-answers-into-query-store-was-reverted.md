---
name: writing-action-answers-into-query-store-was-reverted
kind: dead-end
description: "Writing action answers into the TanStack Query store instead of waiting for reads was tried and reverted: it hid failed reads and let late answers win."
anchors:
  - path: source/app/ui/src/api/query-client.ts
    blob: e9cbaed9a728
  - path: source/app/ui/src/api/queries.ts
    blob: 5627571fe50c
confidence: suspect
---

A mutation stays pending until the reads after it are done, unless it failed or has
`meta.closesAtOnce` (`source/app/ui/src/api/query-client.ts:33-40`, `source/app/ui/src/api/queries.ts:14`).

Reported by the session that tried the alternative, not re-checked: writing each answer with
`setQueryData` / `setQueriesData` was reverted because those calls mark a query successful and clear
its error, so `source/app/ui/src/window/last-read.ts:12-13` said "Up to date" over a failed read.
Parallel settings changes also answer with whole objects, so a late answer overwrote a newer one
(`source/app/ui/src/screens/settings/notifications.tsx:31`).
