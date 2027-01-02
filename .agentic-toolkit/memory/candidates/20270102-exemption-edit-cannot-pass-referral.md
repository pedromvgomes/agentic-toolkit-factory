---
about: "A change to lydite's exemptions made through gt fails lydite/referral"
saw: [".gt-repo.yaml", ".lydite/exemptions.yml"]
---

`.lydite/exemptions.yml` is rendered by `gt repo sync` from `lydite.exemptions` in `.gt-repo.yaml`
(header of `.lydite/exemptions.yml`), so an edit touches both files. lydite fails, rather than refers,
a pull request that changes the exemptions file together with any other path
(`bundledWithExemptions` in lydite/lydite `source/cli/internal/referral`), and `/lydite clear` does
not clear a failure. Merging such a pull request takes a ruleset bypass.
