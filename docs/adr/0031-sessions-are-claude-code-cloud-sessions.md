# Sessions are Claude Code cloud sessions

## Context

The Factory runs agentic-toolkit's skills without a person at a terminal
([ADR 0013](0013-the-first-version-runs-skills-not-workflow-definitions.md)). Something has to run
each skill, hold the maintainer's subscription credential, and say what the run is doing.

## Decision

A session is a Claude Code cloud session on the maintainer's subscription.

This replaces [ADR 0002](0002-subscription-credentials-are-injected-and-never-enter-the-container.md),
[ADR 0006](0006-one-container-per-execution-supervised-by-a-durable-object.md) and
[ADR 0014](0014-only-the-container-opens-connections.md). The Factory runs no container for a session,
holds no subscription credential and swaps none into traffic, and no harness but Claude Code runs a
session.

- **Starting.** There is one routine for each kind of work, and the routine fixes the model: Opus for
  detailing, Sonnet for implementing, the maintainer's choice for reviewing. `sessions` queues each
  session, runs at most three at once, and starts one through its routine with its kind, name and
  instructions. It gets back a reference to the run or an error. Only a queued session starts.
- **Following.** Nothing can be sent into a running session. The skills decide how a session works,
  and all information about it comes from its hooks, `ask` and `finish`. The server's only way to
  stop a running session is its answer when the hooks ask whether to go on. A session that waits for
  the maintainer holds no slot, and one that stops reporting is marked as lost.
- **Checking.** A session may start after its issue changed, so it checks the SHA-256 of the text it
  was started for and stops when the text differs.

The subscription is the maintainer's own, the sessions act on the maintainer's own repositories,
there is one user, and the Factory is offered to nobody else. A change to any of these reopens this
decision.

## Rejected alternatives

**A container of the Factory's own for each session.** It isolates a run better and lets the Factory
supervise its processes, at the price of an image, a credential proxy and a supervisor to build and
keep, and of putting a subscription login behind infrastructure of the Factory's.

**An Anthropic API key.** It bills per token on top of a subscription already paid for.

## Consequences

- A cloud session is less isolated than a container of the Factory's own would be, and reaches GitHub
  with access of its own. Branch protection, CI and the review of each pull request bound what it
  does.
- A skill's rules are followed by a model, not enforced.
- The Factory depends on what routines and hooks offer. What they cannot say, the Factory does not
  know.
- A stop takes effect only when the session's hooks next ask.
