---
about: "no lydite component covers the contracts/ npm packages, across all four of them"
saw:
  - .lydite/components.yml
  - .lydite/exemptions.yml
targets: contract-npm-packages-outside-licence-gate
verdict: still-true
---

The core claim holds: `.lydite/components.yml` has no npm component for any folder under `contracts/`.
Corrections: there are three `go-test` components there (`rest-api-contract`, `sessions-api-contract`,
`notifications-api-contract`), not one. `.lydite/exemptions.yml` lists `package-lock.json` for four
contract folders, while `contracts/sessions-api` and `contracts/notifications-api` lock with
`pnpm-lock.yaml`, so their listed paths do not exist.
