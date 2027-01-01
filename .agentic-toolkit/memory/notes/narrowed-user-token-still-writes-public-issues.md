---
name: narrowed-user-token-still-writes-public-issues
kind: gotcha
description: Narrowing a GitHub App user token to one repository does not stop it opening issues in another public repository.
anchors:
  - path: spikes/github-as-maintainer/RESULT.md
    blob: 6872c2072be9
  - path: docs/adr/0019-the-factory-has-one-github-app.md
    blob: 5ad36dfd0373
confidence: verified
---

A user token narrowed to one repository is refused a label in another repository and a branch without
`contents`, but still opens an issue in another public repository; a private one is not tested
(`spikes/github-as-maintainer/RESULT.md:21`). The un-narrowed token also carries the maintainer's ruleset
bypass: it merged while `lydite/referral` was pending (`RESULT.md:19`,
`docs/adr/0019-the-factory-has-one-github-app.md:30`).
