---
description: Relate records in the REST API by an explicit id field, never by matching titles or request text.
---

# Relate records in the REST API by an explicit id field, never by matching titles or request text

Titles and requests get reworded, and unrelated work can share them, so a relation guessed from text
hides the wrong record or misses the right one. Without the id, the records are unrelated.

## Applies to

Schemas and descriptions under `contracts/rest-api/`, the daemon's mock cases in
`source/app/daemon/internal/mock/`, and server code that relates one record to another.

## Example

A plan that plans a piece of work again names its `workId`. A later plan with the same title and no
`workId` is another piece of work.
