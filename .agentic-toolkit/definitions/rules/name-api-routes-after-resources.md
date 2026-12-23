---
description: Name each REST API route after the resource it answers, never after a screen that shows it.
---

# Name each REST API route after the resource it answers, never after a screen

Several clients read the contract, so a route shaped like one screen ties every one of them to that
screen's layout and bundles unrelated answers into one response.

## Applies to

Paths, domain files and schema names under `contracts/rest-api/`.

## Example

`GET /api/v1/inbox`, `/executions` and `/dispatch` each answer one resource. A `GET /api/v1/overview` or
`/floor` that returns all of them for one screen does not.
