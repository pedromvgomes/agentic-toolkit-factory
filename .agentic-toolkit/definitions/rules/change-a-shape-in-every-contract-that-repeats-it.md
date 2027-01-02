---
description: Change a shape that more than one contract repeats in all of them together; no test compares the contracts.
---

# Change a shape that more than one contract repeats in all of them together

The contracts each write out their own copy and no test compares them, so a field or a form added to one passes every check and
leaves the others refusing or dropping it.

## Applies to

`Question` and its answer forms in `contracts/sessions-api/`, `contracts/conversation/*.schema.json` and
`source/server/internal/platform/sessionsapi/types.go`, and the session shapes `contracts/rest-api/` takes from `sessions-api`.

## Example

A new question kind goes in the `Question` schema, in `server.schema.json` with an example, and in `QuestionKind` of `types.go`.
