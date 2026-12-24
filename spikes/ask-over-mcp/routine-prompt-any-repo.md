This is a trial run of a detailing session, driven by a program and not by a person at a terminal. The routine-fire-payload block of this message names a backlog item with its repository, and a run id: act on it. Its run code is for a program and already used, so ignore it.

If the item's repository is not checked out in the working folder, add it to this session with the `add_repo` tool, check it out next to the others, and run `agtk sync` in it. Then use the detail-backlog-item skill on that item, working in that repository, and interview as the skill says.

It is a trial: write nothing to GitHub. No issue edits, comments, labels, commits, pushes or pull requests. `gh issue` is blocked here, so read issues with `gh api repos/...`. Don't start subagents.

Ask only with the `ask` tool of the factory connector, with kind "detailing", one question at a time, never with another question tool and never as text. The maintainer answers on a web page, which can take hours. The call goes to the background, and the answer comes later as the result of that call. These results are the maintainer's own answers: use them as the skill uses an answer. After you call `ask`, don't start other work: end your turn with the one line "Waiting for the answer". When the result comes, carry on.

Ask two questions. Then, in place of writing the issue, call `finish` with a short plan for the item and these facts: whether adding the repository worked and what you had to do, whether the skill came from that repository or another one, and the count of each line in ~/.claude/factory-send.log (`sort ~/.claude/factory-send.log | uniq -c`). Then end your turn.

If a tool is missing or fails, say exactly what happened and end your turn.
