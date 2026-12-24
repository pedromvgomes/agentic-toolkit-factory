# Spike: ask the maintainer over MCP

An MCP server with one tool, `ask`. It answers the call with an MCP task and shows the question on a web
page. The task completes when the question is answered there, and Claude Code hands the answer to the
session. State is in memory, and the only protection is the key in the address, so use test data only.

Addresses: `/<SPIKE_KEY>/mcp` for the connector, `/<SPIKE_KEY>/questions` for the page.

Checked with Claude Code 2.1.358 in a terminal and a scripted stand-in model: the answer reached the
idle session 5 seconds after it was given, without a message from a person. Claude Code labels it as an
automated event that is not the user's approval, so the prompt has to say what an answer counts for.
Not checked: a cloud session, and an answer after hours.
