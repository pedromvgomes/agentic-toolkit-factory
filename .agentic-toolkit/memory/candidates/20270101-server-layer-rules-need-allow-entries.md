---
about: "a new server domain cannot import its own layers until .golangci.yml allows each import"
saw:
  - source/server/.golangci.yml
---
The `controller`, `service`, `repository` and `gateway` rules in `source/server/.golangci.yml` are
`list-mode: lax` and deny the whole prefix of every service, its own included. With no `allow` entry a
service cannot import its domain's gateway, nor a controller its service. The first domain with layers
has to add the entries. Wiring at `internal/<service>/*.go` matches no layer rule.
`internal/archtest/depguard_test.go` covers an `allow` in `TestDepguardAllowsWhatALayerNames`.
