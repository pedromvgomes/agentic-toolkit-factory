---
description: A test of the Mac app's browser suite that changes the mock data starts its own daemon with `ownDaemon`.
---
# Start a daemon of its own for a browser test that changes the mock data

The suite's tests run beside one another against one daemon, so a change to its data shows in the others and
fails them at random.

## Applies to

Tests under `source/app/ui/e2e/`.

## Example

`await ownDaemon(page, baseURL, ['outage'])`, never a `POST` to `/daemon/v1/mock/` of the shared daemon on port 4710.
