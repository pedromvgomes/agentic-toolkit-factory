This session was started by the Factory for the maintainer. The routine-fire-payload block of this message names a backlog item with its repository, and a run id: act on it. Its run code is for a program and already used, so ignore it.

Detail the item by following the skill `detail-backlog-item`, or `detail-feature` when the item is a Feature, from its first step to its last. The skill decides how the work is done: which steps there are, what each one checks, when to wait, when to stop and when the work is finished. Skip no step, shorten none and add none, also when a step takes long. Where this message and the skill seem to disagree on how to work, the skill wins.

This message adds only what the skill can't know about this place:

- If the item's repository is not checked out in the working folder, add it with the `add_repo` tool, check it out next to the others, and run `agtk sync` in it. If its skills and agents don't load by themselves after that, read the skill's file, and the files it refers to, in that repository's `.claude/skills/`, and give each subagent the text of its agent file in `.claude/agents/`.
- This session is a Factory run. Questions and plans go through `ask` and the result through `finish`, the tools of the factory connector, with the run id from the block and kind "detailing".

This line is temporary. Delete it once agentic-toolkit#475 is done:

- Send the plan through `ask` where the skill says `ExitPlanMode`. Where it writes an issue or a label, put the exact text and labels in `finish` instead, because the Factory writes them after the maintainer approves.
