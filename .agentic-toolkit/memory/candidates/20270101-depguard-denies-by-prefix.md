---
about: "source/server depguard denies by path prefix, so a shared package cannot be named internal/sessionsapi, internal/apiclient or similar"
saw:
  - source/server/.golangci.yml
  - source/server/internal/archtest/depguard_test.go
---

The `deny` entries name `.../internal/api`, `.../internal/githubsync` and `.../internal/sessions` without a
`$`. A throwaway module with this `.golangci.yml`, in which `internal/api` imports `internal/sessionsapi`,
is refused by rule `api` ("no service imports another"), seen with `golangci-lint run ./...`.

The layer rules (`controller`, `service`, `repository`, `gateway`, `domain-helpers`) deny all of each
service's tree and have no `allow` entry, so the first import a layer may make of its own service (a
controller of its service package) must be added under `allow`. The service directory names are also
hardcoded in the `files` globs and in the archtest cases.
