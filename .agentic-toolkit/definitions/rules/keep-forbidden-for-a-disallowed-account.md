---
description: Never answer an app with 403 `forbidden` for anything but an account that is not allowed.
---

# Never answer an app with 403 `forbidden` for anything but an account that is not allowed

The Mac app's daemon reads 403 `forbidden` as a disallowed account, so any other refusal sent that way
tells the maintainer that the wrong Google account is signed in.

## Applies to

Refusals in `source/server/` and in the OpenAPI contracts under `contracts/`, including one that `api`
passes on from `sessions` or `notifications`.

## Example

A repository owner that the server does not act for is refused with a code of its own, never with
`forbidden`.
