# The apps hold two WebSockets, and notifications delivers what they are told

## Context

An app needs two things as they happen: to learn that something changed, and to hold the conversation
between a session's agent and the maintainer. Changes come from GitHub and from sessions, and a phone
whose app is not running is told by a push.

## Decision

There are two WebSockets to the apps.

- `sessions` serves the conversation and nothing else: questions, answers, mock pictures and replay of
  what an app missed. The REST contract holds no question or answer route.
- `notifications` serves the socket that says something changed, `GET /factory/v1/notifications`, for
  changes from GitHub and from sessions alike.

`notifications` delivers everything the apps are told, the signal and the push, and stores the phones,
the notification kinds, the quiet hours and what was sent. A push passes through Google.

A publish to `notifications` never fails the request that causes it.

- For a notification or its settlement, the sender retries and the same id is delivered once.
  `sessions` keeps an outbox in its database. `api`, which keeps no events, publishes again what its
  periodic check finds.
- A change signal is sent once and not retried, since an app reads again when it connects.

A sender chooses a notification's id, starting `api-` or `sessions-` so the two never collide. The same
content under the same id delivers nothing more, other content is 409 `id_conflict`, and settling an
unknown id succeeds.

This amends [ADR 0025](0025-the-server-signals-the-apps-over-a-websocket.md): `notifications` serves
the signal, at that route. Its rules hold: a message says only that something changed, the app reads
again at each message and each time it connects, and the server closes the connection when the token
it was opened with expires.

The messages of the conversation are not decided here.

## Rejected alternatives

**One WebSocket for both.** One service would serve it, so either `sessions` would have to hear of
changes on GitHub or `notifications` would have to carry a conversation it knows nothing about.

**Each service pushing to phones itself.** Quiet hours, kinds and phones would have two owners, and
delivering an id once would need both to agree.

## Consequences

- An app holds two connections while a conversation is open.
- A lost change signal costs a late read. A notification that `api` fails to publish waits for its
  periodic check.
