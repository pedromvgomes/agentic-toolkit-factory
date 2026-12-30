# The agtk-factory command is retired

## Context

[ADR 0013](0013-the-first-version-runs-skills-not-workflow-definitions.md) made `agtk-factory` the
process inside each Execution's container. An Execution is now a Claude Code cloud session, which has no
container of the Factory's. The command was a CLI whose `run <definition>` returned an error for every
Workflow Definition, because the first version runs skills and the Factory has no engine.

## Decision

`source/factory`, the `agtk-factory` command, is deleted, with its build, checks and release. The Mac
app is the one module toleo releases.

## Rejected alternatives

**Keeping it until Workflow Definitions return.** Every release would have to leave it out, and every
check and dependency update would be spent on a program that does nothing. Whether they return is open.

**Keeping it as the start of the command that a session's hooks run.** The backlog plans such a command
([#22](https://github.com/pedromvgomes/agentic-toolkit-factory/issues/22)). It shares nothing with this
one but the name and the CLI framework, which the Mac app's daemon uses too.

## Consequences

- No release of `agtk-factory` was ever published, so nobody has one to replace.
- The plain `vX.Y.Z` tags belong to no module.
- The command for a session's hooks starts without this code. Where it lives is settled with that item.

This supersedes what ADR 0013 says of `agtk-factory` and the container, and what ADRs 0001, 0011 and 0012
say of `agtk-factory`.
