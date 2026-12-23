# Result

Run on 2026-12-23 on macOS with Claude Code 2.1.357, `@anthropic-ai/claude-agent-sdk` 0.3.357 and
a `claude setup-token` token that completed a model call. The container image pins its own Claude
Code version (`source/image/bom.json`), which this run does not cover.

| Question | Answer |
| --- | --- |
| Does `claude -p "/usage"` return the plan's limits? | **No.** It exits 0 with `usage_report: null` and prints only the session's own cost and token counts. |
| Can the email of the token's account be read in a documented way? | **No.** |

`control.mjs` asks the same of the machine's own `claude` sign-in, on the same versions. It gets a
usage report with `weekly_all` and `weekly_scoped` limits, and an `accountInfo()` with an email. So
both answers above follow from the `setup-token` token, not from the way of asking.

## The email

- `claude auth status --json` reports `loggedIn: true` and `authMethod: "oauth_token"`, with no
  email field. It reports the same for a made-up token, so it is not a check that a token works.
- The Agent SDK's `accountInfo()` returns only `tokenSource` and `apiProvider`. Its `AccountInfo`
  type declares `email`, which is absent for this token.
- The `/usage` stream holds no email address.

## The limits

The SDK documents `usage_report.rate_limits` as `null` when the plan's usage cannot be had, for
example when the token lacks the `user:profile` scope
(<https://code.claude.com/docs/en/agent-sdk/typescript>). Here the whole `usage_report` is null.

A model call with the same token does carry limit information, in a `rate_limit_event` message of
the `stream-json` output:

- Documented (`SDKRateLimitEvent`, same page): `status`, `resetsAt` and `utilization`.
- Seen: `status`, `resetsAt`, `rateLimitType: "seven_day"` and no top-level `utilization`. The
  share used is in `unifiedWindows.seven_day.utilization`, and a per-scope share in
  `usageScopes`. Neither field is documented.
- Only a seven-day window appears. Which windows exist depends on the plan.

The event comes with a model call, so it gives the limits as of the last call, not on demand.
