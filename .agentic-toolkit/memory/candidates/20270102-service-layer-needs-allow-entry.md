---
about: "A service package of source/server importing its own domain's repository or gateway"
saw: ["source/server/.golangci.yml"]
---

The `service` rule in `source/server/.golangci.yml` denies every package under each service's
`internal/<service>`, its own repositories and gateways included, although its comment says a service
may use them. An import of one fails the lint until the rule gets an `allow` entry for it. Name the
layer package in that entry, never the domain's root, which would open every layer under it.
