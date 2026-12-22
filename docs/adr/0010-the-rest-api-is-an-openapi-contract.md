# The REST API is an OpenAPI contract that no side owns

## Context

The macOS app, the Android app and the Worker are built apart, in different languages, and other
clients, such as an MCP server, can use the same API. Screens and routes land separately.

## Decision

`contracts/rest-api/` holds an OpenAPI 3.1 document with every type, route, error and one example
of each answer. The contract depends on neither TypeScript nor Kotlin, and each side checks itself
against it in CI.

- Every path starts with `/api/v<N>/`. Adding a response field stays in the same version; removing
  or changing one needs the next once something implements the contract. A new enum value or union variant stays in the same version,
  and a client shows one it does not know generically.
- The Worker is strict both ways: it refuses a request with anything the contract does not define,
  and its CI fails on a response field the contract lacks. Clients ignore response fields they do
  not know, so an installed app survives an added field.
- TypeScript types are generated from the document and committed, and CI fails when they differ.

## Rejected alternatives

**JSON Schema with a route table of our own.** A second format to write and check, where OpenAPI
already covers routes, errors and examples.

**Go types as the source.** The contract would then depend on one side's language.

**Clients that refuse unknown fields.** Every added field would need both apps updated at once.

## Consequences

- A change to the contract is a change of its own that names every side it reaches.
