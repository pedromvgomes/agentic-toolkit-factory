---
about: "Why the web UI's actions wait for the reads after them instead of writing their answers into the query store"
saw:
  - "source/app/ui/src/api/query-client.ts"
---

Writing each action's answer into the TanStack Query store, with no action waiting for a read, was tried
in `source/app/ui/src/api/queries.ts` and reverted. `setQueryData` and `setQueriesData` mark a query as
successful and clear its error, so `source/app/ui/src/window/last-read.ts` says "Up to date" over a failed
read. Parallel settings changes write whole objects, so a late answer overwrites a newer one
(`source/app/ui/src/screens/settings/notifications.tsx`). `source/app/ui/src/api/query-client.ts` waits,
and a mutation whose dialog closes at once opts out with `meta.closesAtOnce`.
