---
about: "go.vipengele.org/github v0.2.0 has the calls the Factory App gateway needs"
saw: "The gateway is built on v0.2.0: installations, installation repositories, issue update, suspended installations and token expiry. The note vipengele-github-lacks-app-gateway-calls describes v0.1.0."
---

`source/server/go.mod` requires `go.vipengele.org/github v0.2.0`, and
`source/server/internal/api/github/gateway/factoryapp.go` calls `Installations`, `RepositoryInstallation`,
`InstallationRepositories` and `UpdateIssue`, and matches `github.ErrSuspended`.
