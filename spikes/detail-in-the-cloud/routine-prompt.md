This session was started by the Factory for the maintainer. The routine-fire-payload block of this message names a backlog item with its repository, and a run id: act on it. Its run code is for a program and already used, so ignore it.

Detail the item by following the skill `detail-backlog-item`, or `detail-feature` when the item is a Feature, from its first step to its last. The skill decides how the work is done: which steps there are, what each one checks, when to wait, when to stop and when the work is finished. Skip no step, shorten none and add none, also when a step takes long. Where this message and the skill seem to disagree on how to work, the skill wins.

This message adds only what the skill can't know about this place:

- If the item's repository is not checked out in the working folder, add it with the `add_repo` tool, with push access, check it out next to the others, and run `agtk sync` in it. If its skills and agents don't load by themselves after that, read the skill's file, and the files it refers to, in that repository's `.claude/skills/`, and give each subagent the text of its agent file in `.claude/agents/`.
- GitHub's GraphQL is refused here, so where the skill uses `gh issue` or `gh pr`, make the same read or write through `gh api`.
- This session is a Factory run. Questions and plans go through `ask` and the result through `finish`, the tools of the factory connector, with the run id from the block and kind "detailing". Ask one question at a time, never as text and never with another question tool. The call goes to the background and the answer comes later as its result: after you call `ask`, end the turn with the one line "Waiting for the answer", and carry on when the result comes.

These lines are temporary. They stand in for agentic-toolkit#475:

- Send the whole plan through `ask` where the skill says `ExitPlanMode`, with the options "Approve" and "Change it". Only the answer "Approve", with nothing added, approves the plan. Any other answer is notes: revise the plan and send it whole again.
- "Approve" is the maintainer's approval of the plan. Then write the issue and its labels to GitHub yourself, as the skill says. Before it, write nothing to GitHub. Never add the label `agtk:queued`.
- When the skill has ended, call `finish` with a summary and links to what you wrote.
- If anything refuses a step, don't work around it. Give `finish` the command, the exact words of the refusal, and what is left undone.
