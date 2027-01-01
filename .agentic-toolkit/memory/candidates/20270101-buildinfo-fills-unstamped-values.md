---
about: "Reading the release stamp of a Go program built on go.vipengele.org/cli"
saw: ["source/server/internal/api/release.go"]
---

`buildinfo.Read()` fills a value that `-ldflags` did not stamp from Go's own build info, so a
development build would report a pseudo-version or a revision. `release()` in
`source/server/internal/api/release.go` reports `dev` for both whenever `info.IsDev()`, and
`source/server/internal/api/release_test.go` builds with and without the stamp.
