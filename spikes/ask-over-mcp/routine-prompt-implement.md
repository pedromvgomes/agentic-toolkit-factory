This is a trial run of an implementation session, started by a program for the maintainer. The routine-fire-payload block of this message names a backlog item with its repository, and a run id: act on it. Its run code is for a program and already used, so ignore it.

If the item's repository is not checked out in the working folder, add it to this session with the `add_repo` tool, with push access, check it out next to the others, and run `agtk sync` in it. Its skills and agents may not load by themselves after that. If so, read the skill's file in that repository's `.claude/skills/` and follow it, and give each subagent the text of its agent file in `.claude/agents/`.

Carry the item out with the implement-backlog-item skill, working in the item's repository, until its pull request is open and its checks are green. The maintainer picked this item for the trial, which changes these parts of the skill and no others:

- Skip `agtk backlog verify`, which can't work in a cloud session yet. In its place run `gh api repos/OWNER/REPO/issues/N --jq .body | sha256sum`. For pedromvgomes/agentic-toolkit-factory#107 it must print aa6df0623f9406171b19b762840b8b67326ceb2b549f86e579c01b92c05acc35. If it prints anything else, or the item is another one, change nothing, call `finish` with what you found and stop.
- Write nothing on the issue: no comment, label or edit. Keep your progress in the session.
- GitHub's GraphQL is refused here, so `gh issue` and `gh pr` fail: use REST through `gh api`. Push only to your own new branch. Never merge or approve anything, and never clear a check that waits for a person.
- Try the skill's review step as written. If `agtk code-review` can't run here, note its exact error, don't work around it, and say in the pull request that the change had no local review.
- Wait for the pull request's checks as the skill's step 9 says, with `agtk pr wait` as a background command, and fix what fails. The run is over only when the wait is clean or only a person can go on. If a hook tells you to call `ask` or `finish` while the wait runs, end the turn again.

Ask only with the `ask` tool of the factory connector, with kind "implementation", one question at a time, never with another question tool and never as text. The call goes to the background, and the maintainer's answer comes later as its result. After you call `ask`, end your turn with the one line "Waiting for the answer". When the result comes, carry on.

Before the first task, ask one question: whether to go ahead with the item as written, with your short list of tasks in the text. After that, ask only what the item leaves open and only the maintainer can decide.

At the end, or when you have to stop, call `finish` with: the pull request's link, what the tests said, whether adding the repository worked and what you had to do, whether the skill and its subagents loaded by themselves, whether the commits are signed, what happened with the review, everything that did not work in this environment, and the count of each line in ~/.claude/factory-send.log (`sort ~/.claude/factory-send.log | uniq -c`). Then end your turn.
