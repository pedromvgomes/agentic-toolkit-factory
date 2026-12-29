# The Factory has one GitHub App

## Context

The Factory acts on GitHub in two ways: as itself, to read and label Backlog items, and as the
maintainer, for what only a person's account may do. Code is written by Claude Code cloud sessions,
which reach GitHub with access of their own.

## Decision

The Factory has one GitHub App, the Factory App. It replaces both Apps of ADR 0003.

- Acting as itself, the server takes installation tokens with `issues: write` and `metadata: read`
  only, each for one repository.
- Acting as the maintainer, it uses the App's user token.
- The server is the only holder of the App's private key and client secret. No token of the App
  enters a session.

## Rejected alternatives

**Two Apps, one of them without code permissions.** GitHub itself would then keep the key used for
issue work away from code. It costs a second registration, key and installation, which the
maintainer judges unnecessary complexity for one person's own repositories.

## Consequences

- The App holds contents and pull requests write, so its key can mint a token that writes code in
  every repository the App is installed on. That the server's own tokens reach issues only is a rule
  of its code, not a property of the registration.
- A user token acts with the maintainer's rights, their ruleset bypass included, so it can merge a
  pull request whose required checks have not passed.
