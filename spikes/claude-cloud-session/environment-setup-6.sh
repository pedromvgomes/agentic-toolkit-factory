#!/bin/bash
# Test environment 6: agtk is built from its source. Hooks swap the one-time code in the start text for a key,
# send each step to the factory server and check how a turn ends.
export PATH="$HOME/.local/bin:$PATH"
apt-get update -qq && apt-get install -y -qq minisign openssh-client || true
# Releases of a repository that the session does not have are blocked, so build agtk from a public clone.
git clone -q --depth 1 https://github.com/pedromvgomes/agentic-toolkit.git /tmp/agtk-src &&
  mkdir -p "$HOME/.local/bin" && (cd /tmp/agtk-src/source/toolkit && go build -o "$HOME/.local/bin/agtk" ./cmd/agtk) || true
ln -sf "$HOME/.local/bin/agtk" /usr/local/bin/agtk
for repo in */; do
  [ -f "$repo/.agentic-toolkit/manifest.yaml" ] || continue
  (cd "$repo" && agtk sync) || echo "agtk sync failed in $repo"
done
mkdir -p "$HOME/.claude"
cat > "$HOME/.claude/factory-hooks.json" <<'JSON'
{"hooks":{
"UserPromptSubmit":[{"hooks":[{"type":"command","command":"python3 $HOME/.claude/factory-hook.py"}]}],
"PreToolUse":[{"hooks":[{"type":"command","async":true,"command":"python3 $HOME/.claude/factory-hook.py"}]}],
"PostToolUse":[{"hooks":[{"type":"command","command":"python3 $HOME/.claude/factory-hook.py"}]}],
"PostToolUseFailure":[{"hooks":[{"type":"command","async":true,"command":"python3 $HOME/.claude/factory-hook.py"}]}],
"Stop":[{"hooks":[{"type":"command","command":"python3 $HOME/.claude/factory-hook.py"}]}]}}
JSON
# One repository: the session starts inside it. Several: in the folder above them. So both get the hooks.
for dir in ./ */; do
  mkdir -p "$dir/.claude"; file="$dir/.claude/settings.json"; [ -f "$file" ] || echo '{}' > "$file"
  jq -s '.[0] * .[1]' "$file" "$HOME/.claude/factory-hooks.json" > /tmp/settings.json && cp /tmp/settings.json "$file"
done
cat > "$HOME/.claude/factory-hook.py" <<'PY'
# Sends one step to the factory server, and lets a turn end only after `ask` or `finish`.
import datetime, json, os, re, subprocess, sys
URL = os.environ.get("FACTORY_URL", "https://factory-ask-533044414213.europe-west1.run.app")
home = os.path.expanduser("~/.claude")
flag, keyfile = home + "/factory-may-end", home + "/factory-run-key"
e = json.load(sys.stdin)
name, tool, note = e["hook_event_name"], e.get("tool_name") or "", ""
session = os.environ.get("CLAUDE_CODE_REMOTE_SESSION_ID") or e["session_id"]
if name == "UserPromptSubmit" and os.path.exists(flag): os.remove(flag)
if name in ("UserPromptSubmit", "PostToolUse") and not os.path.exists(keyfile):
    code = r"Run code: ([0-9a-f]{48})"
    found, note = re.search(code, e.get("prompt") or ""), "code in the prompt"
    if not found and os.path.exists(e.get("transcript_path") or ""):
        found, note = re.search(code, open(e["transcript_path"]).read()), "code in the transcript"
    if not found: note = "no code"
    if found:
        body = json.dumps({"code": found[1], "session": session})
        got = subprocess.run(["curl", "-sSf", "-m", "20", "-d", body, URL + "/exchange"], capture_output=True, text=True)
        note += ", exchanged" if got.returncode == 0 else ", exchange failed: " + got.stderr.strip()[:80]
        if got.returncode == 0:
            with open(os.open(keyfile, os.O_CREAT | os.O_WRONLY, 0o600), "w") as f: f.write(got.stdout)
    with open(home + "/factory-send.log", "a") as log: log.write(note + "\n")
if name == "PostToolUse" and tool.startswith("mcp__") and tool.endswith(("__ask", "__finish")):
    if "Not accepted" not in json.dumps(e.get("tool_response")): open(flag, "w").close()
if name == "Stop":
    note = "allowed" if os.path.exists(flag) else "allowed, second try" if e.get("stop_hook_active") else "sent back"
    if note == "sent back":
        print(json.dumps({"decision": "block", "reason": "The maintainer has no message from this turn. "
            "Call the factory connector's `ask` tool with a question, or `finish` when the work is done."}))
step = {"session": session, "event": name, "tool": tool,
        "agent": e.get("agent_type") or "", "ms": int(e.get("duration_ms") or 0), "note": note,
        "at": datetime.datetime.now(datetime.timezone.utc).isoformat()}
# curl runs on its own, so that sending never holds Claude up; its HTTP status goes to a log.
send = ('curl -sS -m 20 -o /dev/null -w "%{http_code}\\n" -H "Authorization: Bearer $(cat "$3")" '
        '-H "content-type: application/json" -d "$1" "$2/hooks"')
with open(home + "/factory-send.log", "a") as log:
    subprocess.Popen(["sh", "-c", send, "sh", json.dumps(step), URL, keyfile], stdin=subprocess.DEVNULL,
                     stdout=log, stderr=log, start_new_session=True)
PY
