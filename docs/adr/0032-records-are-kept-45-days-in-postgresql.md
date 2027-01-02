# Records are kept 45 days in PostgreSQL

## Context

A session leaves a record: what it was asked, what it said and did, its questions and its result.
`notifications` records what it sent. These hold text a model produced or read, which can include
repository content, so they should not accumulate indefinitely.

## Decision

Records are kept in PostgreSQL, each service's in its own database
([ADR 0029](0029-the-server-is-three-services.md)), for 45 days, and the service that holds a record
deletes it. A transcript is capped in size. Settings, such as the covered repositories, phones and
quiet hours, are not records and stay until removed.

This replaces [ADR 0008](0008-execution-records-live-in-durable-object-sqlite-and-r2.md).

## Rejected alternatives

**An object store for transcripts.** It is a second store to run and back up, for one person's
capped transcripts.

**Keeping records indefinitely.** Transcripts accumulate content the Factory has no use for after a
session is settled, and a retention window bounds how long that content exists.

## Consequences

- After 45 days a session's record and transcript are gone. Anything that must outlive them lives in
  the pull request or issue the session touched.
