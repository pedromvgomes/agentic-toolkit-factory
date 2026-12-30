---
about: "Why a cloud session cannot test a GitHub credential"
saw:
  - "spikes/github-as-maintainer/README.md"
---

A Claude Code cloud session's proxy puts its own credential on every call to `api.github.com`, so
a test of another token from there answers about the session's credential. The GitHub spike that
needs a user token runs on the maintainer's machine, as
`spikes/github-as-maintainer/README.md` says.
