#!/bin/bash
# Pedro's setup script, then the hooks of the factory test.
set -e
export GIT_CONFIG_GLOBAL="${GIT_CONFIG_GLOBAL:-/root/.agtk-gitconfig}"
export PATH="$HOME/.local/bin:$PATH"
LOG=/root/agtk-setup.log
: > "$LOG"
log() { echo "$*" | tee -a "$LOG" >&2; }
command -v ssh-keygen >/dev/null 2>&1 || { apt-get update -qq && apt-get install -y -qq openssh-client; } \
  || log "openssh-client install failed (commits will be unsigned)"
command -v minisign >/dev/null 2>&1 || { apt-get update -qq && apt-get install -y -qq minisign; } \
  || log "minisign install failed (the agtk install will refuse to run)"
# The page that names the latest release answers 403 in sessions, the download redirect does not.
latest() { curl -fsSI -o /dev/null -w '%{redirect_url}' "https://github.com/$1" | sed -n 's|.*/download/v\([^/]*\)/.*|\1|p'; }
if command -v agtk >/dev/null 2>&1; then
  agtk update --yes --no-completion || log "agtk update failed (continuing with $(agtk version))"
else
  curl -fsSL https://raw.githubusercontent.com/pedromvgomes/agentic-toolkit/main/install.sh |
    AGTK_VERSION="$(latest pedromvgomes/agentic-toolkit/releases/latest/download/checksums.txt)" sh
fi
if command -v lydite >/dev/null 2>&1; then
  lydite update || log "lydite update failed (continuing with $(lydite version))"
else
  curl -fsSL https://github.com/lydite/lydite/releases/latest/download/install.sh |
    LYDITE_VERSION="$(latest lydite/lydite/releases/latest/download/install.sh)" sh \
    || log "lydite install failed (continuing without it)"
fi
if command -v gt >/dev/null 2>&1; then
  gt update || log "gt update failed (continuing with $(gt version))"
else
  curl -fsSL https://raw.githubusercontent.com/pedromvgomes/gt/main/install.sh |
    GT_NO_COMPLETION=1 GT_VERSION="$(latest pedromvgomes/gt/releases/latest/download/checksums.txt)" sh \
    || log "gt install failed (continuing without it)"
fi
for repo in /home/user/*; do
  [ -f "$repo/.agentic-toolkit/manifest.yaml" ] || [ -f "$repo/.agentic-toolkit.yaml" ] || continue
  log "agtk sync in $repo"
  (cd "$repo" && agtk sync) || log "agtk sync failed in $repo (continuing)"
done
# The factory's hooks, added to the ones that agtk rendered.
mkdir -p "$HOME/.claude"
cat > "$HOME/.claude/factory-hooks.json" <<'JSON'
{"hooks":{
"SessionStart":[{"hooks":[{"type":"command","command":"PATH=$HOME/.local/bin:$PATH agtk cloud init 2>&1 || true"}]}],
"UserPromptSubmit":[{"hooks":[{"type":"command","command":"python3 $HOME/.claude/factory-hook.py"}]}],
"PreToolUse":[{"hooks":[{"type":"command","async":true,"command":"python3 $HOME/.claude/factory-hook.py"}]}],
"PostToolUse":[{"hooks":[{"type":"command","command":"python3 $HOME/.claude/factory-hook.py"}]}],
"PostToolUseFailure":[{"hooks":[{"type":"command","async":true,"command":"python3 $HOME/.claude/factory-hook.py"}]}],
"Stop":[{"hooks":[{"type":"command","command":"python3 $HOME/.claude/factory-hook.py"}]}]}}
JSON
# One repository: the session starts inside it. Several: in the folder above them. So both get the hooks.
for dir in /home/user /home/user/*/; do
  mkdir -p "$dir/.claude"; file="$dir/.claude/settings.json"; [ -f "$file" ] || echo '{}' > "$file"
  jq --slurpfile add "$HOME/.claude/factory-hooks.json" '.hooks = reduce ($add[0].hooks | to_entries[]) as $e
    (.hooks // {}; .[$e.key] += $e.value)' "$file" > /tmp/settings.json && cp /tmp/settings.json "$file"
  [ ! -d "$dir/.git" ] || echo "/.claude/" >> "$dir/.git/info/exclude"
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
# The name in the start text becomes the session's name.
title = re.search(r"^Session name: (.{1,200})$", e.get("prompt") or "", re.M) if name == "UserPromptSubmit" else None
if title:
    print(json.dumps({"hookSpecificOutput": {"hookEventName": name, "sessionTitle": title[1]}}))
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
