---
about: "the read-only token github-sync needs for pull requests and checks is wider than the App's recorded issues-only installation tokens"
saw:
  - docs/adr/0019-the-factory-has-one-github-app.md
  - docs/THREAT_MODEL.md
  - .agentic-toolkit/repo.md
---

ADR 0019 (Decision, first bullet), `docs/THREAT_MODEL.md:126-128` and the Boundaries of
`.agentic-toolkit/repo.md` say the server acting as the App takes installation tokens with
`issues: write` and `metadata: read` only. Issue #190 keeps pull requests, reviews, checks and
commit statuses in github-sync, read with short-lived read-only tokens from api (#90), which needs
pull_requests, checks and statuses read. Issue #12 states both rules in one body
(read with `gh api repos/pedromvgomes/agentic-toolkit-factory/issues/12` on 2027-01-01).
