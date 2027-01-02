# Only the container opens connections

Replaced by [ADR 0031](0031-sessions-are-claude-code-cloud-sessions.md).

## Context

The Worker drives a container that may wait on a person, be told to stop, and be replaced by
another. The container's process is Go and the Worker is TypeScript.

## Decision

`agtk-factory` is the process in the container, and it is the daemon of
[ADR 0011](0011-the-worker-is-layered-and-reusable-code-comes-from-vipengele.md). The Worker starts
it once when the container starts. It listens on nothing: it asks the reserved internal host of
[ADR 0006](0006-one-container-per-execution-supervised-by-a-durable-object.md) for its next command
and reports back there. It saves and restores its own session through that host, so the container
holds no storage credential.

What the two say to each other is written as JSON Schema with one example per message in
`contracts/container/`, apart from the REST API, so that nothing on the internal host is ever a
public route.

## Rejected alternatives

**A server in the container.** Every host would have to give the Worker a way in.

**A command executed in the container for each instruction.** Every host would need to support it,
and each instruction would take two hops to reach the running process.

**Cloudflare's container backup for saved sessions.** It ties saving to one host.

## Consequences

- A waiting request keeps the Durable Object awake while a container runs.
- Stopping a process that does not answer means ending its container.
- The internal host's operations include taking a command and storing and fetching the
  container's own saved session.
- A model session shares the container and can reach those operations for its own session only.
