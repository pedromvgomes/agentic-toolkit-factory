---
about: "lydite's licence gate does not look at the contract's npm dependencies"
saw: [".lydite/components.yml"]
---

`contracts/rest-api/` is not a lydite component, and its JS files are excluded in
`.lydite/components.yml` for the orphan gate, so the licence gate never reads
`contracts/rest-api/package.json`. `.lydite/exemptions.yml` still lists its lockfile for
unread patch and minor bumps.
