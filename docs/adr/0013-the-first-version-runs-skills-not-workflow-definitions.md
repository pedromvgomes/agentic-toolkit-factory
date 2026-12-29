# The Factory's first version runs skills, not Workflow Definitions

## Context

agentic-toolkit's skills already carry the order of work for detailing, planning, implementing and
reviewing: tasks, verification, review and the pull request. A Workflow Definition around them would
be a second orchestrator over the first.

## Decision

The Factory's unit of work is a predefined action: detail, plan, implement or review. Each action is
the corresponding agentic-toolkit skill run as a session, with the GitHub permissions and providers
fixed for that action. `agtk-factory` is the process in the container: it runs the session, relays
its questions and commands, and saves the session's files when it ends a turn. The Factory adds no
gate of its own around a skill.

## Rejected alternatives

**Workflow Definitions from the start.** Step checkpoints, gates a model cannot skip and new kinds
of work without a release are what they add; none is needed before the actions have been run.

## Consequences

- An action that proves to need gates or checkpoints becomes a Workflow Definition later.
- What a run may skip is bounded by the action's token permissions, CI and the review of its pull
  request.
- Resuming restores the saved session and working copy.
- A new kind of action is a release of the Factory.

This supersedes ADR 0004, and the parts of ADRs 0006, 0007 and 0008 that speak of steps.
