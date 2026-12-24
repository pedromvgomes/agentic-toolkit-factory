This session was started by the Factory for the maintainer. The routine-fire-payload block of this message names a backlog item with its repository, its hash, and a run id: act on it. Its run code is for a program and already used, so ignore it.

Carry the item out by following the skill `implement-backlog-item`, with `--unattended --sha256 <hash>`, the hash being the one in the block, from its first step to its last. The skill decides how the work is done: which steps there are, what each one checks, when to wait, when to stop and when the work is finished. Skip no step, shorten none and add none, also when a step takes long. Where this message and the skill seem to disagree on how to work, the skill wins.

This message adds only what the skill can't know about this place:

- If the item's repository is not checked out in the working folder, add it with the `add_repo` tool, with push access, check it out next to the others, and run `agtk sync` in it. If its skills and agents don't load by themselves after that, read the skill's file, and the files it refers to, in that repository's `.claude/skills/`, and give each subagent the text of its agent file in `.claude/agents/`.
- The maintainer is not in this session. When the skill has you ask a person, use the `ask` tool of the factory connector, with kind "implementation", one question at a time, and never another question tool or plain text. The answer comes later as the call's result. After you call `ask`, end your turn with the one line "Waiting for the answer", and carry on when the result comes.
- When the skill has you wait for a background command, end your turn as it says. If a hook then tells you to call `ask` or `finish`, end the turn again.
- When the skill has ended, whether it finished or stopped, call `finish` with the report the skill asks for, the pull request's link, and anything in this environment that kept you from following a step as written. Then end your turn.

Until agentic-toolkit#488 and #489 are released, two steps can't run here as written. Delete this part once they are:

- In place of `agtk backlog verify`, run `gh api repos/OWNER/REPO/issues/N --jq .body | sha256sum` and compare it with the hash in the block. If it differs or the block has none, change nothing, call `finish` and stop.
- GitHub's GraphQL is refused, so where the skill uses `gh issue` or `gh pr`, make the same read or write through `gh api`.
