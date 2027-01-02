# The server acts on GitHub only as the Factory App

## Context

[ADR 0019](0019-the-factory-has-one-github-app.md) gives the server two identities: the Factory App,
for issues only, and the maintainer, through the App's user token. The user token carries all of the
maintainer's rights, is a stored credential to keep fresh, and needs the maintainer to connect their
account. A session writes to GitHub as the maintainer's own account, so a queue label applied by that
account does not show that a person applied it.

## Decision

The server acts on GitHub only as the Factory App, with installation tokens. Each token is for one
repository and holds only the permissions of its use, and those uses include pull requests and
merging.

The server starts only what the maintainer queued or started in the app. GitHub naming the Factory App
as the one who queued an item is the proof. The Factory releases a blocked item only when GitHub names the
Factory App as the one who queued it before and nobody has edited its body since that queuing, so a queue
label that any person's account applied never leads to a release. An item edited since stays blocked.

This amends [ADR 0019](0019-the-factory-has-one-github-app.md): there is one App and its tokens enter
no session, but the server takes no user token, needs no client secret, and its tokens as the App are
not limited to issues.

## Rejected alternatives

**The App's user token for what the maintainer does.** It can do everything the maintainer can, their
ruleset bypass included, on every repository the App reaches, and cannot be narrowed to one use.

**Trusting the queue label whoever applied it.** A session holds the maintainer's account, so it could
queue work that no person asked for.

## Consequences

- What the server does on GitHub shows as the App's doing. An approval or a merge is the App's, with
  the App's rights, and not the maintainer's ruleset bypass.
- The App's private key can write code and merge in every repository the App is installed on. That
  each token is narrowed is a rule of the server's code, not a property of the registration.
- An item whose queue label anything but the Factory App applied is not started, even when the
  maintainer applied it by hand on GitHub.
