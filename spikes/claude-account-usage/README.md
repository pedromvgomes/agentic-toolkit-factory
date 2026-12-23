# Claude account and plan limits spike

A throwaway spike. With nothing but a `claude setup-token` token, does `claude -p "/usage"` report
the plan's limits, and can the email of the token's account be read in a documented way?

`probe.mjs` tries `claude auth status --json`, `claude -p --output-format stream-json --verbose
"/usage"` and the Agent SDK's `accountInfo()` in an empty home directory, so the machine's own
sign-in answers none of them. It replaces the token and every email with a marker.

Run it in your own terminal, from this directory:

```bash
npm ci
read -rs "CLAUDE_CODE_OAUTH_TOKEN?Token: " && export CLAUDE_CODE_OAUTH_TOKEN   # zsh
node probe.mjs | tee output.txt
unset CLAUDE_CODE_OAUTH_TOKEN
```

`node control.mjs`, run without the token, asks the same of the machine's own sign-in and prints
only whether limits and an email are present. It shows that a "no" from the probe comes from the
token.

Record the answers in `RESULT.md`.
