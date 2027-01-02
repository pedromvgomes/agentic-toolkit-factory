# Covered repositories are chosen in the app

## Context

The Factory App can be installed on more repositories than the maintainer wants the Factory to work
on, and an installation says only what the server can reach.

## Decision

The maintainer chooses the covered repositories in the app, and `api` stores them. The Factory App's
installations are only the candidates.

Each covered repository has an automatic pick-up switch, off unless switched on. It governs only what
the Factory starts on its own. What the maintainer queues or starts always runs.

Nothing picks work up on its own. The rule for doing so, including what then vouches for an item's
text, is not decided here.

This replaces and amends no record.

## Rejected alternatives

**Covering every repository the App is installed on.** Installing the App, which GitHub offers for all
repositories at once, would put each of them in the Factory's reach to work on.

## Consequences

- Covering a repository and installing the App on it are two steps, and a repository is covered only
  through the app.
- Switching automatic pick-up on changes nothing until a rule for picking up work is decided.
