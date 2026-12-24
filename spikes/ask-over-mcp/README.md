# Spike: ask the maintainer over MCP

An MCP server with one tool, `ask`. It answers the call with an MCP task and shows the question on a web
page. The task completes when the question is answered there, and Claude Code hands the answer to the
session. State is in memory, and the only protection is the key in the address, so use test data only.

Addresses: `/<SPIKE_KEY>/mcp` for the connector, `/<SPIKE_KEY>/questions` for the page, `/exchange` and
`/hooks` for a session's hooks. "Start a session" on the page fires the routine at `FIRE_URL` with
`FIRE_TOKEN`. The text it sends holds a one-time code; a hook exchanges it for a key of that run only, and
sends each step with that key. The hooks are in `../claude-cloud-session/environment-setup-5.sh`.

Checked with Claude Code 2.1.358 in a terminal and a scripted stand-in model: the answer reached the
idle session 5 seconds after it was given, without a message from a person. Claude Code labels it as an
automated event that is not the user's approval, so the prompt has to say what an answer counts for.
In a cloud session started by a routine, an idle session picked up an answer after about a minute.

The longer a question is open, the less often the server asks to be checked: see `interval`. The page shows
how far apart the checks really were. Not checked: an answer after hours, and intervals over 30 seconds.
