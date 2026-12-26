#!/bin/bash
# Runs at the end of the environment's setup script. Replaces the hooks of the earlier tests
# (spikes/detail-in-the-cloud/environment-setup-8.sh) with the ones of this spike.
# Usage: setup-addition.sh <commit of this repository to take the hook from>
set -euo pipefail
at="$1"
mkdir -p "$HOME/.claude"
curl -fsSL -o "$HOME/.claude/factory-hook.py" \
  "https://raw.githubusercontent.com/pedromvgomes/agentic-toolkit-factory/$at/spikes/implement-in-the-cloud/factory-hook.py"
for dir in /home/user /home/user/*/; do
  file="$dir/.claude/settings.json"
  mkdir -p "$dir/.claude"
  [ -s "$file" ] || echo '{}' > "$file"
  # A repository that commits its settings must not show this as a change to commit.
  [ ! -d "$dir/.git" ] || git -C "$dir" update-index --skip-worktree .claude/settings.json 2>/dev/null || true
  jq '
    .hooks = ((.hooks // {}) | map_values(map(select(any(.hooks[]?; .command // "" | contains("factory-hook.py")) | not))))
    | reduce ("UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop", "StopFailure") as $event (.;
        .hooks[$event] += [{hooks: [{type: "command", timeout: 20, command: "python3 $HOME/.claude/factory-hook.py"}]}])
    | .env += {AGTK_ASK_TOOL: "mcp__factory__ask", AGTK_FINISH_TOOL: "mcp__factory__finish"}
  ' "$file" > "$file.new"
  mv "$file.new" "$file"
done
echo "factory hooks of spikes/implement-in-the-cloud at $at"
