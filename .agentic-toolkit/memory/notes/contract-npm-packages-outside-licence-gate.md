---
name: contract-npm-packages-outside-licence-gate
kind: gotcha
description: No lydite component covers the contracts/ npm packages, so a green licence gate says nothing about their dependencies.
anchors:
  - path: .lydite/components.yml
    blob: a2befca2ca01
  - path: .lydite/exemptions.yml
    blob: 16e53150eaf2
confidence: verified
---

The only lydite component under `contracts/` is `rest-api-contract`, a `go-test` one
(`.lydite/components.yml:82`), and the JS files of `contracts/rest-api/` and `contracts/session-tools/`
are excluded (`.lydite/components.yml:93`, `:95`). No npm component covers either `package.json`, so
the licence gate does not check their packages. Both lockfiles are still listed for unread patch and
minor bumps (`.lydite/exemptions.yml:21-22`).
