# Spike: finish and stop an implementing run in a cloud session

Runs for #144. A routine on Sonnet starts `implement-backlog-item` in a cloud session.

- `routine-prompt.md`: the routine's text.
- `setup-addition.sh`: the last line of the environment's setup script runs it. It installs the hook.
- `factory-hook.py`: names the session, refuses the steps of a cancelled run, and checks how a turn ends.
  It writes each step to `~/.claude/factory-steps.jsonl` in the session.
- `cancelled.txt`: stands in for the server. The hook reads it from the branch
  `claude/project-thread-u9b2n7` before each step.

Results go to `RESULT.md`.
