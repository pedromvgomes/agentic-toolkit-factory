---
description: A confirmation dialog in the Mac app's web UI reads what it acts on once and sends that version.
---

# Send from a confirmation dialog the version it read when it opened

A read that refreshes under an open dialog lets a press merge or queue a version newer than the one on screen when the person confirmed.

## Applies to

Dialogs in `source/app/ui/src/` that ask before an action, and the hooks in `src/api/queries.ts` they read with.

## Example

A dialog reads through a `readOnce` hook such as `usePullRequestOnce`, never `usePullRequests` or another
query that is read again. `MergeDialog` sends the `headCommit` of the list's entry, and nothing when its read has another.
