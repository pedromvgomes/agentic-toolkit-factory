# Listing an installation's repositories takes a token over all of it

## Context

[ADR 0033](0033-the-server-acts-on-github-only-as-the-factory-app.md) makes each installation token one
repository's. GitHub lists an installation's repositories to no narrower token than one over the whole
installation.

## Decision

Every installation token is for one repository, except the one that lists an installation's repositories.
That one covers the installation with `metadata: read` only and is never handed to a caller.

This amends [ADR 0033](0033-the-server-acts-on-github-only-as-the-factory-app.md): everything else it
decides holds.

## Consequences

- The server holds a token that reads the metadata of every repository of an installation while it lists
  them.
