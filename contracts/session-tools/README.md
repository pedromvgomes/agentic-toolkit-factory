# The input of the session tools

The JSON Schema (2020-12) of what a session hands to the Factory through its two tools. Each file
is the `inputSchema` of its tool, and Claude reads the descriptions in it.

## Files

- `ask.schema.json`: the input of `ask`, which puts a question, a plan or a mock to the maintainer.
- `finish.schema.json`: the input of `finish`, which ends the session with its report.
- `examples/`: what one detailing session sends, numbered in order, and one mock from a planning
  session. A file name ends in `.ask.json` or `.finish.json`, which says the schema it is held to.
- `schemas.test.js`: holds the examples to the schemas, and the schemas to what they refuse.

## What the schema cannot check

`question.recommended` is the position of an option that exists. The schema bounds it to the four
positions there can be, so the receiver of `ask` checks it against the length of `options`.

`run` in `ask` and `finish` is a string the model sends. The receiver knows the Execution from the
session's own connection and refuses a call whose `run` names another.

`mock.file` is a path the model chooses. The receiver reads it with no more access than the session
has.

No schema has `allOf`, `anyOf` or `oneOf` at the top level, which the API refuses. `if`/`then`/`else`
ties `kind` to its object.

## What becomes what in the REST contract

| Sent through a tool | In `contracts/rest-api/` |
|---|---|
| `progress.step` | `progress.summary` |
| `progress.settled` | `settledDecisions`, with its length in `progress.decisions.settled` |
| `progress.left` | `progress.decisions.left` |
| `mock.file` | the picture's route, `GET /api/v1/executions/{id}/questions/{questionId}/mock` |

No test compares the two contracts.

## Check

```bash
npm ci && npm test
```
