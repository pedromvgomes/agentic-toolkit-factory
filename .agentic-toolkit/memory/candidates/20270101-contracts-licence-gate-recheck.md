---
about: "contracts/ npm packages are still outside every lydite npm component"
saw:
  - .lydite/components.yml
  - .lydite/exemptions.yml
targets: contract-npm-packages-outside-licence-gate
verdict: still-true
---

The only component under `contracts/` is `rest-api-contract`, `runner: go-test`
(`.lydite/components.yml:62-65`). The `*.js` excludes are at `:73` and `:75`. Both
`package-lock.json` files are listed at `.lydite/exemptions.yml:21-22`.
