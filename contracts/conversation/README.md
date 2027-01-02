# The conversation between the apps and sessions

The JSON Schema (2020-12) of every message that passes over the WebSocket between an app and
`sessions`, on which the maintainer reads what sessions ask and answers them.

## Files

- `server.schema.json`: what `sessions` sends.
- `app.schema.json`: what an app sends.
- `examples/`: one message each. A file name ends in `.server.json` or `.app.json`, which says the
  sender and so the schema it is held to.
- `schemas.test.js`: holds the examples to the schemas, and the schemas to what they refuse.

## The connection

- `GET /factory/v1/sessions/conversation`, upgraded to a WebSocket. A session's id is `<type>-<hash>`,
  so none is `conversation`.
- One connection per app carries every session. Each message about a session names it.
- The upgrade carries the Google ID token in `Authorization`. A refused upgrade is answered as a REST
  route answers the same caller. The server closes the connection with 1008 when the token expires, as
  in `docs/adr/0025-*`.
- On the Mac the daemon holds the connection, never the web page. How the page talks to the daemon is
  not part of this contract.
- Each message is one text frame that holds one JSON object with a `type`. No message is larger than
  15 MiB, and the app and the server both accept one of that size.

## The messages

| Sender | `type` | When |
|---|---|---|
| server | `question` | Once for each open question after connecting, and when one opens. |
| server | `synced` | After the open questions of a new connection. |
| server | `settled` | A question is closed. Sent to every connected app. |
| server | `file` | The reply to `file_request`. |
| server | `refused` | The reply to a message that cannot be carried out. |
| app | `answer` | The maintainer answers a question. |
| app | `file_request` | The app wants the content of a question's file. |

### Questions

A question is of kind `question`, `plan`, `mock` or `message`, with the fields of `Question` in
`contracts/sessions-api`. The one a `question` message holds is open, so it has no `answer` and no
`answeredAt`.

A `message` question is what the session said outside `ask`, which the server makes from what the
hooks report. No tool sends it. The session waits on it, and it is a question in every other way: a
session has at most one open, an answer settles it, and `synced` and `settled` apply to it. Whether
the reply reaches the session is not decided by this contract.

### Answers and what acknowledges them

A `question` takes `option` or `text`, a `plan` and a `mock` take `approved` or `notes`, and a
`message` takes `text`. An approval carries no notes. A kept answer with `option` also carries that
option's `label`, so `settled` has it and `answer` does not.

`settled` with the sender's own answer is the acknowledgement. The server sends it only once the
answer is stored. The same answer sent again is answered with the same `settled`. A `settled` with
neither `answer` nor `answeredAt` means that the question closed without an answer, because the session
ended or a later question took its place. It does not by itself say that the session ended.

### Synced

An app keeps no position. At `synced` it drops every question it holds that was not sent again on
this connection. Where it had sent an answer to one and saw no `settled`, it reads the session over
REST to learn whether that answer is the one kept, and keeps the words until then.

### Refusals

`refused` holds a `code` and a `detail`. `sessionId` and `questionId` are each present when the message
held one that fits `app.schema.json`, whether or not it exists, and absent otherwise.

| `code` | The message |
|---|---|
| `session_not_found` | names a session there is none of |
| `question_not_found` | names a question the session has none of |
| `answer_does_not_fit` | answers in a form or with an option the question does not take |
| `question_not_open` | answers a question that is closed with another answer or with none |
| `answer_not_stored` | holds an answer that could not be stored. The app keeps the words. |
| `file_not_available` | asks for a file that cannot be given |
| `invalid_message` | is not one of `app.schema.json` |

### Files

A question has at most one file, of at most 10 MiB before encoding and of any media type. Only a mock
has one, an `image/svg+xml` picture, and a mock whose picture did not arrive has no `file`. The
`question` message describes the file, and the app asks for its content with `file_request`, also for
a settled question.

## What is untrusted

A model writes or chooses every string of a question and of its file, `name` and `mediaType`
included. Any string that is not Markdown is plain text and is never rendered as markup. A file's
`name` is a label to show, never a path. An app draws a picture as an image and never puts it into
a page as markup, and it loads no remote content the picture refers to and runs no script in it.
Markdown follows the rules of `Markdown` in `contracts/sessions-api`: a client that renders it loads
no remote content from it, renders no raw HTML, and opens only its http and https links, each only
when the person follows it. Where it leaves an image out, it shows a link to it with the image's
alternative text.

## What the schemas cannot check

The order of the messages and the rules above, that an answer fits the kind of its question, that
`recommended` and `option` are positions of options that exist, the size of a whole message, and that
`size` and `data` agree.

No test compares these shapes with `contracts/sessions-api`.

## Check

```bash
gmake install-conversation test-conversation
```
