# The REST API contract

The OpenAPI 3.1 document for everything the apps and other clients read from the Worker and ask it
to do (`docs/adr/0010-the-rest-api-is-an-openapi-contract.md`). It depends on no implementation
language: each side checks itself against it.

## Files

- `openapi.yaml`: the entry document. It holds the version and the security scheme, declares the
  shared components and lists every path.
- `common.yaml`: the parts more than one domain uses.
- `domains/<domain>.yaml`: one file per domain, with its path items under `paths` and its own types
  under `schemas`.
- `redocly.yaml` and `rules.js`: what the check enforces. `rules.test.js` holds it to refusing
  `rules.test.yaml`.

## Changing the contract

1. Edit the domain's file, or create one. List each new path in `openapi.yaml`:

   ```yaml
   paths:
     /api/v1/things:
       $ref: ./domains/things.yaml#/paths/things
   ```

2. Reference shared parts from a domain file as `../common.yaml#/schemas/IssueRef`, and declare a
   part that moves to `common.yaml` under `components` in `openapi.yaml`.
3. Run the check:

   ```bash
   npm ci && npm test
   ```

   It bundles the document into `dist/openapi.yaml` and lints the bundle, so the lines it reports
   are lines of that file.

A change to the contract is a change of its own, and its description names every side it reaches:
the Worker, the macOS app, the Android app and any other client. Adding a response field, an enum
value or a union variant stays in `v1`; removing or changing a field needs the next version once
something implements the contract.

## What a route holds

- Its path starts with `/api/v1/`, and each operation names the Feature it answers to in
  `x-features`.
- Every answer has a schema and an example: one for each success answer and one for each error
  code. The examples form one dataset, so a detail route answers for what a list shows.
- An error is `application/problem+json`. Its schema composes `Problem` with the codes the route
  can answer:

  ```yaml
  schema:
    allOf:
      - $ref: ../common.yaml#/schemas/Problem
      - type: object
        properties:
          code:
            enum: [stale_head]
    unevaluatedProperties: false
  examples:
    stale_head:
      value: {title: The pull request has new commits, status: 409, code: stale_head}
  ```

- Every object schema sets `additionalProperties: false`, or `unevaluatedProperties: false` where
  it composes others with `allOf`. A schema composed into others stays open itself. This binds what
  the Worker sends and accepts. A client ignores a response field it does not know and never
  validates an answer against these schemas, so a model generated from them has to allow unknown
  fields.
- A session is an Execution that can wait for the maintainer and pause at the subscription's
  limit. It is started, read, answered and cancelled under `/api/v1/executions`.
- A caller-chosen id makes a request that creates something safe to repeat, so a retry after a
  lost answer creates nothing more. A planning session starts with a `startId`: one used before
  answers with the Execution it queued, whatever else the body says. A reply to a review finding
  carries a `replyId` in its path, and is posted once. A detailing session needs no id, since a
  Feature has at most one detailing Execution that has not ended.
- A list or a count takes `../common.yaml#/parameters/Repository`. Narrowed, an answer about what
  needs the maintainer carries `../common.yaml#/schemas/Elsewhere`. The summary and the
  Executions carry none, since the inbox answers it.
- A list that grows without bound takes `../common.yaml#/parameters/Cursor` and answers
  `nextCursor` while there is more.
- A `GET` takes `../common.yaml#/parameters/IfNoneMatch`, sends the `ETag` header and answers
  `../common.yaml#/responses/NotModified`. The GitHub connection's browser callback is the exception.
- Each answer is read on its own, so counts in two answers can disagree until both are read again.
  A client counts what needs the maintainer, by type, from the inbox's items, so that a count
  agrees with the list beside it. The
  summary's totals are not the inbox's count.
- An answer read from GitHub carries `../common.yaml#/schemas/GitHubRead`. An action on GitHub
  answers `GitHubNotUsable` and `GitHubUnreachable`.
- A model or somebody outside may have written any Markdown an answer holds, so a client that
  renders it loads no remote content from it, an image among them, renders no raw HTML, and opens
  only its `http` and `https` links, and each only when the person follows it.
