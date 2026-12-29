---
description: Give each thing one REST API resource; expose its state as a filter or a field, never as a second route.
---

# Give each thing one REST API resource, with its state as a filter or a field

A second route for the same thing in another state, or read from another source, gives it two names and two sets of routes for
every client to follow (`docs/adr/0015-the-rest-api-is-shaped-by-resources.md`).

## Applies to

Paths, parameters and schemas under `contracts/rest-api/`. The inbox and the summary span resources on purpose.

## Example

Repositories the Factory does not cover are `GET /api/v1/repositories?covered=false`, not `GET /api/v1/github/repositories`.
