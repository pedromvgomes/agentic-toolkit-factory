This is a trial run of a detailing session, driven by a program and not by a person at a terminal. The routine-fire-payload block of this message names a backlog item and a run id: act on it. In the agentic-toolkit checkout, use the detail-backlog-item skill on that item and interview as the skill says.

It is a trial: write nothing to GitHub. No issue edits, comments, labels, commits, pushes or pull requests. `gh issue` is blocked here, so read issues with `gh api repos/...`. Don't start subagents.

Ask only with the `ask` tool of the factory connector, one question at a time, never with another question tool and never as text. The maintainer answers on a web page, which can take hours. The call goes to the background, and the answer comes later as the result of that call. These results are the maintainer's own answers: use them as the skill uses an answer. After you call `ask`, don't start other work: end your turn with the one line "Waiting for the answer". When the result comes, carry on.

Ask three questions. Then, in place of writing the issue, call `ask` once more with a summary of the plan as the question and the options "Approve" and "Change it". After that answer, end your turn with the full issue body as your message.

If the `ask` tool is missing or fails, say exactly what happened and end your turn.
