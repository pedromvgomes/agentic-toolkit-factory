#!/bin/bash
# Test environment 3: a session with several repositories, started by a web request.
export PATH="$HOME/.local/bin:$PATH"
apt-get update -qq && apt-get install -y -qq minisign openssh-client || true
if [ -f agentic-toolkit/install.sh ]; then sh agentic-toolkit/install.sh || true; fi
for repo in */; do
  [ -f "$repo/.agentic-toolkit/manifest.yaml" ] || continue
  (cd "$repo" && agtk sync) || echo "agtk sync failed in $repo"
done
mkdir -p "$HOME/.claude"
# Hooks go in each repository and in the folder above them; FROM shows which place loads.
pwd > "$HOME/.claude/factory-root"
cat > "$HOME/.claude/factory-hooks.json" <<'JSON'
{"PreToolUse":[{"hooks":[{"type":"command","command":"python3 $HOME/.claude/factory-step.py FROM"}]}],
"PostToolUse":[{"hooks":[{"type":"command","command":"python3 $HOME/.claude/factory-step.py FROM"}]}],
"PostToolUseFailure":[{"hooks":[{"type":"command","command":"python3 $HOME/.claude/factory-step.py FROM"}]}],
"Stop":[{"hooks":[{"type":"command","timeout":3600,"command":"python3 $HOME/.claude/factory-turn.py FROM"}]}]}
JSON
for repo in ./ */; do
  file="$repo/.claude/settings.json"
  mkdir -p "$repo/.claude"; [ -f "$file" ] || echo '{}' > "$file"
  sed "s#FROM#from:$repo#" "$HOME/.claude/factory-hooks.json" > /tmp/hooks.json
  jq --slurpfile add /tmp/hooks.json '.hooks = reduce ($add[0] | to_entries[]) as $e
    (.hooks // {}; .[$e.key] += $e.value)' "$file" > /tmp/settings.json && cp /tmp/settings.json "$file"
done
cat > "$HOME/.claude/factory-step.py" <<'PY'
# Runs before and after each tool call: notes the step for the run screen's timeline.
import json, os, sys, time
e = json.load(sys.stdin)
row = {"at": time.strftime("%H:%M:%S", time.gmtime()), "from": sys.argv[1], "event": e["hook_event_name"], "tool": e.get("tool_name")}
row.update(agent=e.get("agent_type"), ms=e.get("duration_ms"), size=len(json.dumps(e.get("tool_response"))))
open(os.path.expanduser("~/.claude/factory-steps.log"), "a").write(json.dumps(row) + "\n")
PY
cat > "$HOME/.claude/factory-turn.py" <<'PY'
# Runs when Claude ends a turn: checks the JSON, then waits for the maintainer's answer on a branch.
import hashlib, json, os, subprocess, sys, time
BRANCH = "claude/project-thread-kc5aeb"
DIR = "spikes/claude-cloud-session/answers3"
home = os.path.expanduser("~/.claude")
turn = json.load(sys.stdin)
def log(kind, **more):
    line = {"at": time.strftime("%H:%M:%S", time.gmtime()), "from": sys.argv[1], "kind": kind, **more}
    open(home + "/factory-turn.log", "a").write(json.dumps(line) + "\n")
def block(reason):
    print(json.dumps({"decision": "block", "reason": reason}))
    sys.exit()
def problem(text):
    try: out = json.loads(text)
    except ValueError: return "the last message is not JSON on its own"
    if not isinstance(out, dict) or out.get("status") not in ("question", "plan", "done"):
        return "status must be question, plan or done"
    p = out.get("progress")
    if not isinstance(p, dict) or not {"step", "settled", "left_estimate"} <= set(p):
        return "progress needs step, settled and left_estimate"
    q = out.get("question")
    if out["status"] == "question":
        if not isinstance(q, dict) or not q.get("text") or not isinstance(q.get("options"), list):
            return "question needs text and options"
        if not all(isinstance(o, dict) and o.get("label") and o.get("description") for o in q["options"]):
            return "every option needs a label and a description"
    if out["status"] == "plan" and not out.get("plan"): return "plan is empty"
text = turn.get("last_assistant_message") or ""
# When two places load this hook, only the first one handles a turn (a new turn is 5 s or more later).
mark = home + "/factory-" + hashlib.sha1(text.encode()).hexdigest() + str(int(time.time() / 5))
try: os.close(os.open(mark, os.O_CREAT | os.O_EXCL))
except FileExistsError: log("second hook, skipped"); sys.exit()
bad = problem(text)
if bad:
    log("refused", why=bad, start=text[:80])
    block("Not accepted: " + bad + ". End the turn with only the JSON object, no other text.")
out = json.loads(text)
log("accepted", status=out["status"], resumed=turn.get("stop_hook_active"))
if out["status"] == "done": sys.exit()
state = home + "/factory-turn.json"
st = json.load(open(state)) if os.path.exists(state) else {"n": 0, "asked": ""}
asked = json.dumps(out.get("question") or out.get("plan"))
if asked != st["asked"]: st = {"n": st["n"] + 1, "asked": asked, "since": time.time()}
json.dump(st, open(state, "w"))
n, start = st["n"], time.time()
repo = open(home + "/factory-root").read().strip() + "/agentic-toolkit"
while time.time() - start < 900:
    ref = "+refs/heads/" + BRANCH + ":refs/factory/answers"
    got = subprocess.run(["git", "-C", repo, "fetch", "-q", "origin", ref], capture_output=True, text=True)
    show = ["git", "-C", repo, "show", "refs/factory/answers:%s/%d.txt" % (DIR, n)]
    answer = subprocess.run(show, capture_output=True, text=True)
    if answer.returncode == 0:
        log("answered", n=n, waited=int(time.time() - st["since"]))
        if answer.stdout.strip() == "END TURN": sys.exit()
        block("The maintainer answered: " + answer.stdout.strip())
    if got.returncode: log("fetch failed", why=got.stderr[:120])
    time.sleep(20)
log("still waiting", n=n, waited=int(time.time() - st["since"]))
block("No answer yet. Run the command `true`, then end the turn again with exactly the same JSON.")
PY
