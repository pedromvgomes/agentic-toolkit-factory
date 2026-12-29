---
about: "lydite's licence gate does not look at the contract's npm dependencies"
saw: [".lydite/components.yml"]
---

The only lydite component in `contracts/rest-api/` is `rest-api-contract`, a `go-test` one for the Go
package, and the folder's JS files are excluded in `.lydite/components.yml` for the orphan gate. No
npm component covers `contracts/rest-api/package.json`, so the licence gate does not check its
packages. `.lydite/exemptions.yml` still lists its lockfile for
unread patch and minor bumps.
