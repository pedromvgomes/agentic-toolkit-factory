# One connection per app carries every session's conversation

## Context

An app holds the conversation with `sessions` over a WebSocket. Several sessions can wait on the
maintainer at once, an app is not always connected, and a question can carry a picture that is far
larger than the rest of it.

## Decision

The messages are JSON Schemas in [`contracts/conversation/`](../../contracts/conversation/README.md),
which also states the rules of the connection.

- The socket is `GET /factory/v1/sessions/conversation`.
- One connection per app carries every session, and each message about a session names it.
- On each connection the server sends the questions that are open, then says that it has sent them
  all. An app keeps no position: a question it holds that was not sent again is not open.
- A question's file is not part of the question. The app asks for its content when it wants it.
- A file is at most 10 MiB before encoding, and a message at most 15 MiB.

This amends [ADR 0035](0035-the-apps-hold-two-websockets-and-notifications-delivers.md): the current
state on connecting takes the place of the replay of what an app missed, mock pictures go to an app
on request, and the messages that record leaves open are these. It also settles the conversation's
path, which [ADR 0029](0029-the-server-is-three-services.md) leaves to what serves it.

## Rejected alternatives

**A connection per session.** An app would have to learn which sessions wait before it could connect,
and open and close a socket as each one starts and stops waiting.

**A replayed log.** The server would keep an ordered log of what it sent and each app a position in it,
to arrive at the open questions, which the server can send as they are.

**The picture inside the question.** Every connection would carry the picture of every open mock,
whether or not the maintainer looks at it.

## Consequences

- A question settled while an app is away is not sent to it. An app reads the session over REST for
  what became of it, an answer it sent and saw no `settled` for among them.
- A picture costs a second exchange before it shows.
- A file over 10 MiB cannot pass through the conversation.
