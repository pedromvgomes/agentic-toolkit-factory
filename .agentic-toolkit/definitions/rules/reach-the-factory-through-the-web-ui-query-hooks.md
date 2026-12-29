---
description: In the Mac app's web UI, read and act on the Factory only through the hooks in `src/api/queries.ts`
---
# In the Mac app's web UI, read and act on the Factory only through the hooks in `src/api/queries.ts`

The hooks ask the host for the daemon's address and credential at each call, type the request from the
contract and share one store, which reads again after an action. A `fetch` of a screen's own gets none of that.

## Applies to

Code in `source/app/ui/src/` that sends a request to the REST API. A new request is a new hook there.

## Example

`useCoveredRepositories()` in a screen, never `fetch(...)` or a `useQuery` with its own request.
