---
about: "filtering gh writes by name must cover fields gh adds unasked and label renames"
saw:
  - spikes/github-writes/src/policy.ts
  - spikes/github-writes/RESULT.md
---

`gh issue create --label` sends `projectIds` and `labelIds` (node IDs, not names) in
`createIssue`, so a list of allowed operations also has to list input fields and resolve IDs to
names (`spikes/github-writes/RESULT.md`). `PATCH /repos/{o}/{r}/labels/{name}` with `new_name`
applies the new name to every item carrying the label, so a label rule that only watches
"add label" calls is bypassed by a rename (`checkRest` in `spikes/github-writes/src/policy.ts`).
