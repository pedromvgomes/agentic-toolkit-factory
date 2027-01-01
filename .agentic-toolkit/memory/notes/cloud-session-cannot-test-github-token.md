---
name: cloud-session-cannot-test-github-token
kind: gotcha
description: A Claude Code cloud session's proxy replaces the credential on api.github.com calls, so another GitHub token cannot be tested there.
anchors:
  - path: spikes/github-as-maintainer/README.md
    blob: 3b2b8ec9a3ae
confidence: verified
---

A Claude Code cloud session's proxy puts its own credential on every call to `api.github.com`, so a test of
another token from there answers about the session's credential. A spike that needs a user token runs on the
maintainer's machine (`spikes/github-as-maintainer/README.md`, second paragraph).
