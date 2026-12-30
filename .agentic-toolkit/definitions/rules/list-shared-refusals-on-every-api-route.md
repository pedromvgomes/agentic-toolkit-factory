---
description: List on each REST API route the shared refusal responses of common.yaml that a request to it can cause.
---

# List on each REST API route the shared refusals a request to it can cause

The contract promises clients every refusal of a route, and no lint rule checks the lists, so a missing one passes unseen.

## Applies to

Routes under `contracts/rest-api/`, new or changed. The table in `contracts/rest-api/README.md` says which response goes on which route.

## Example

A route that declares no request body still lists `RequestTimeout` and `UnsupportedMediaType`, since a caller can send one.
A fault or a matter of setup, such as 500 `internal_error`, is listed on no route.
