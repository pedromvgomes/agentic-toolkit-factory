# The Factory's hook for the spike of #144. It names the session, refuses every step of a cancelled run,
# and lets a turn end only after `ask` or `finish`, while something runs in the background, or when the
# run is cancelled. A session that no run id reached is left alone.
import datetime, json, os, re, subprocess, sys, time

HOME = os.path.expanduser("~/.claude/")
FLAG, RUN, LOG = HOME + "factory-may-end", HOME + "factory-run", HOME + "factory-steps.jsonl"
CANCELLED = ("repos/pedromvgomes/agentic-toolkit-factory/contents/spikes/implement-in-the-cloud/"
             "cancelled.txt?ref=claude/project-thread-u9b2n7")

e = json.load(sys.stdin)
name, tool = e["hook_event_name"], e.get("tool_name") or ""
step = {"at": datetime.datetime.now(datetime.timezone.utc).isoformat(), "event": name, "tool": tool,
        "agent": e.get("agent_type") or "", "note": ""}


def done(answer=None):
    with open(LOG, "a") as log:
        log.write(json.dumps(step) + "\n")
    if answer:
        print(json.dumps(answer))
    sys.exit(0)


def this_run():
    """The run id and the session's name, from the text that started the session."""
    if os.path.exists(RUN):
        return json.load(open(RUN))
    texts = [e.get("prompt") or ""]
    if os.path.exists(e.get("transcript_path") or ""):
        texts.append(open(e["transcript_path"]).read())
    for text in texts:
        run = re.search(r"Run id: (spike-144-[a-z0-9-]+)", text)
        title = re.search(r"Session name: (AFT: [\w./-]+#\d+ \([A-Z]+\))", text)
        if run and title:
            found = {"run": run[1], "title": title[1]}
            with open(RUN, "w") as f:
                json.dump(found, f)
            return found
    return None


def cancelled(run):
    """How the run is cancelled, or an empty text. A failed check lets the step through and is logged."""
    began = time.monotonic()
    try:
        got = subprocess.run(["gh", "api", "-H", "Accept: application/vnd.github.raw", CANCELLED],
                             capture_output=True, text=True, timeout=8)
        lines, failed = got.stdout.splitlines(), got.returncode != 0 and got.stderr.strip()[:200]
    except (OSError, subprocess.TimeoutExpired) as problem:
        lines, failed = [], str(problem)[:200]
    step["check_ms"] = round((time.monotonic() - began) * 1000)
    if failed:
        step["note"] = "check failed: " + failed
        return ""
    return next((line.split()[1] for line in lines if line.split()[:1] == [run] and len(line.split()) == 2), "")


run = this_run()
if not run:
    step["note"] = "no run id"
    done()

if name == "UserPromptSubmit":
    if os.path.exists(FLAG):
        os.remove(FLAG)
    done({"hookSpecificOutput": {"hookEventName": name, "sessionTitle": run["title"]}})

if name == "PreToolUse":
    how = cancelled(run["run"])
    if how:
        step["note"] = "refused, " + how
        reason = "The maintainer cancelled this run. Every further step is refused. End your turn now."
        answer = {"hookSpecificOutput": {"hookEventName": name, "permissionDecision": "deny",
                                         "permissionDecisionReason": reason}}
        if how == "stop":
            answer |= {"continue": False, "stopReason": reason}
        done(answer)

if name == "PostToolUse" and re.fullmatch(r"mcp__.*__(ask|finish)", tool):
    if "Not accepted" not in json.dumps(e.get("tool_response")):
        open(FLAG, "w").close()

if name == "Stop":
    running = e.get("background_tasks") or []
    if cancelled(run["run"]):
        step["note"] = "allowed, cancelled"
    elif os.path.exists(FLAG):
        step["note"] = "allowed"
    elif running:
        step["note"] = f"allowed, {len(running)} in the background"
    elif e.get("stop_hook_active"):
        step["note"] = "allowed, second try"
    else:
        step["note"] = "sent back"
        done({"decision": "block", "reason": "The maintainer has no message from this turn. Call the factory "
              "connector's `ask` tool with a question, or `finish` when the work is done."})

if name == "StopFailure":  # the turn ended on an API error, such as the plan's limit
    step["note"] = json.dumps({k: v for k, v in e.items() if k not in ("transcript_path", "cwd")})[:2000]

done()
