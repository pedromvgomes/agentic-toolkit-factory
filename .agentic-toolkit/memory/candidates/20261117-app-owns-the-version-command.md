---
about: "source/app/daemon/main.go"
saw:
  - "go.vipengele.org/cli/core@v0.9.0 app.go, the App's doc comment on the version command"
---

`newApp` in `main.go` adds only `serve`. The cli/core App owns the `version` command, including
`version --json`, and a command of that name added by the tool makes the command tree invalid.
The version it prints comes from the framework's buildinfo, so there is no `-X main.version`
variable: the `Makefile` sets `go.vipengele.org/cli/core/buildinfo.version`. `main_test.go` fixes it
with `cli.WithBuildInfo` so the asserted string is the same under `go run`, `go build` and CI.
