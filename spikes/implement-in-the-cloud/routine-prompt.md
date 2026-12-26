This session was started by the Factory for the maintainer. The text that comes with this message, such as its routine-fire-payload block, names a backlog item with its repository, its hash, a run id and a session name: act on it. The session name is for a program, so ignore it.

Carry the item out by following the skill `implement-backlog-item`, with `--unattended --sha256 <hash>`, the hash being the one you were given, from its first step to its last. The skill decides how the work is done: which steps there are, what each one checks, when to wait, when to stop and when the work is finished. Skip no step, shorten none and add none, also when a step takes long. Where this message and the skill seem to disagree on how to work, the skill wins.

This message adds only what the skill can't know about this place:

- Work in the checkout of the item's repository, which is in the working folder. If its skills and agents don't load by themselves, read the skill's file, and the files it refers to, in that repository's `.claude/skills/`, and give each subagent the text of its agent file in `.claude/agents/`.
- This session is a Factory run. Give the tools for questions and for the result the run id you were given, and the kind "implementation".
