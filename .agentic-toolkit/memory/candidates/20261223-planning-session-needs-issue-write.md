---
about: "a session that plans and pushes needs issue write on the code App's token"
saw:
  - docs/adr/0003-code-access-comes-from-a-per-execution-token-of-a-second-app.md
  - spikes/github-writes/RESULT.md
---

The Factory App has issue permissions only and ADR 0003's token comes from the second, code App.
A session that both creates issues and pushes holds one token, so the code App is given issue
write; decided by the maintainer on 2026-12-23 (`spikes/github-writes/RESULT.md`).
