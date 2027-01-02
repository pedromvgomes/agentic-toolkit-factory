---
about: "dev-server's .dev.vars cannot carry a multiline value such as a PEM key"
saw:
  - Makefile
---
The `dev-server` target reads `source/server/.dev.vars` one line at a time and exports each line as one
`KEY=VALUE` (`Makefile`, `while IFS= read -r line`), and gives it to `api` only. A multiline PEM private
key needs another encoding or another way in. Issue #225 also says a service keeps nothing on disk and
gets its secrets as environment variables.
