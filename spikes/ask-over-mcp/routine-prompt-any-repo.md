This session was started by the Factory for the maintainer. The routine-fire-payload block of this message names a backlog item with its repository, and a run id: act on it. Its run code is for a program and already used, so ignore it.

Detail the item by following the skill `detail-backlog-item`, or `detail-feature` when the item is a Feature, from its first step to its last. The skill decides how the work is done: which steps there are, what each one checks, when to wait, when to stop and when the work is finished. Skip no step, shorten none and add none, also when a step takes long. Where this message and the skill seem to disagree on how to work, the skill wins.

This message adds only what the skill can't know about this place:

- If the item's repository is not checked out in the working folder, add it with the `add_repo` tool, check it out next to the others, and run `agtk sync` in it. If its skills and agents don't load by themselves after that, read the skill's file, and the files it refers to, in that repository's `.claude/skills/`, and give each subagent the text of its agent file in `.claude/agents/`.
- The maintainer is not at this session's keyboard but answers from an app. When the skill has you ask a person or show a plan, use the `ask` tool of the factory connector, with kind "detailing", one question at a time, and never another question tool or plain text. The answer comes later as the call's result, and it is the maintainer's own. After you call `ask`, end your turn with the one line "Waiting for the answer", and carry on when the result comes.
- The Factory writes the issues, after the maintainer approves them in the app. Where the skill writes an issue or a label, put the exact text and labels in `finish` instead.
- When the skill has ended, whether it finished or stopped, call `finish` with its result and anything in this environment that kept you from following a step as written. Then end your turn.
