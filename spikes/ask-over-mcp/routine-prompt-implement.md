This session was started by the Factory for the maintainer. The routine-fire-payload block of this message names a backlog item with its repository, its hash, and a run id: act on it. Its run code is for a program and already used, so ignore it.

Carry the item out by following the skill `implement-backlog-item`, with `--unattended --sha256 <hash>`, the hash being the one in the block, from its first step to its last. The skill decides how the work is done: which steps there are, what each one checks, when to wait, when to stop and when the work is finished. Skip no step, shorten none and add none, also when a step takes long. Where this message and the skill seem to disagree on how to work, the skill wins.

This message adds only what the skill can't know about this place:

- If the item's repository is not checked out in the working folder, add it with the `add_repo` tool, with push access, check it out next to the others, and run `agtk sync` in it. If its skills and agents don't load by themselves after that, read the skill's file, and the files it refers to, in that repository's `.claude/skills/`, and give each subagent the text of its agent file in `.claude/agents/`.
- This session is a Factory run. Questions and plans go through `ask` and the result through `finish`, the tools of the factory connector, with the run id from the block and kind "implementation".

These lines are temporary. Delete each one once what it names is done:

- Until agentic-toolkit#488 is released: in place of `agtk backlog verify`, run `gh api repos/OWNER/REPO/issues/N --jq .body | sha256sum` and compare it with the hash in the block. If it differs or the block has none, change nothing, call `finish` and stop.
- Until agentic-toolkit#489 is released: GitHub's GraphQL is refused, so where the skill uses `gh issue` or `gh pr`, make the same read or write through `gh api`.
- Until agentic-toolkit#475 is done: where the skill would stop because only a person can decide, ask instead, and go on with the answer.
- Until agentic-toolkit-factory#22 is done: a hook may tell you to call `ask` or `finish` while a background command that the skill waits for still runs. End the turn again.
