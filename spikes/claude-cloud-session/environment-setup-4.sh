#!/bin/bash
# Test environment 4: hooks send each step to the factory server and check how a turn ends.
export PATH="$HOME/.local/bin:$PATH"
apt-get update -qq && apt-get install -y -qq minisign openssh-client || true
if [ -f agentic-toolkit/install.sh ]; then sh agentic-toolkit/install.sh || true; fi
for repo in */; do
  [ -f "$repo/.agentic-toolkit/manifest.yaml" ] || continue
  (cd "$repo" && agtk sync) || echo "agtk sync failed in $repo"
done
mkdir -p "$HOME/.claude" .claude
cat > .claude/settings.json <<'JSON'
{"hooks":{
"UserPromptSubmit":[{"hooks":[{"type":"command","command":"python3 $HOME/.claude/factory-hook.py"}]}],
"PreToolUse":[{"hooks":[{"type":"command","async":true,"command":"python3 $HOME/.claude/factory-hook.py"}]}],
"PostToolUse":[{"hooks":[{"type":"command","command":"python3 $HOME/.claude/factory-hook.py"}]}],
"PostToolUseFailure":[{"hooks":[{"type":"command","async":true,"command":"python3 $HOME/.claude/factory-hook.py"}]}],
"Stop":[{"hooks":[{"type":"command","command":"python3 $HOME/.claude/factory-hook.py"}]}]}}
JSON
cat > "$HOME/.claude/factory-hook.py" <<'PY'
# Sends one step to the factory server, and lets a turn end only after `ask` or `finish`.
import datetime, json, os, subprocess, sys
URL = os.environ.get("FACTORY_HOOKS_URL", "https://factory-ask-533044414213.europe-west1.run.app/hooks")
home = os.path.expanduser("~/.claude")
flag = home + "/factory-may-end"
e = json.load(sys.stdin)
name, tool, note = e["hook_event_name"], e.get("tool_name") or "", ""
if name == "UserPromptSubmit" and os.path.exists(flag): os.remove(flag)
if name == "PostToolUse" and tool.startswith("mcp__") and tool.endswith(("__ask", "__finish")):
    if "Not accepted" not in json.dumps(e.get("tool_response")): open(flag, "w").close()
if name == "Stop":
    note = "allowed" if os.path.exists(flag) else "allowed, second try" if e.get("stop_hook_active") else "sent back"
    if note == "sent back":
        print(json.dumps({"decision": "block", "reason": "The maintainer has no message from this turn. "
            "Call the factory connector's `ask` tool with a question, or `finish` when the work is done."}))
step = {"session": os.environ.get("CLAUDE_CODE_REMOTE_SESSION_ID") or e["session_id"], "event": name, "tool": tool,
        "agent": e.get("agent_type") or "", "ms": int(e.get("duration_ms") or 0), "note": note,
        "at": datetime.datetime.now(datetime.timezone.utc).isoformat()}
# curl runs on its own, so that sending never holds Claude up; its HTTP status goes to a log.
send = 'curl -sS -m 20 -o /dev/null -w "%{http_code}\\n" -H "content-type: application/json" -d "$1" "$2"'
with open(home + "/factory-send.log", "a") as log:
    subprocess.Popen(["sh", "-c", send, "sh", json.dumps(step), URL], stdin=subprocess.DEVNULL,
                     stdout=log, stderr=log, start_new_session=True)
PY
