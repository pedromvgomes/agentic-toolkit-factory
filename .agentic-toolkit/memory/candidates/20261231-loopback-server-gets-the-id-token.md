---
about: "The daemon sends the Google ID token to whatever holds a loopback server.url; wrangler dev holds every address of localhost"
saw:
  - "source/app/daemon/internal/factory/server.go, ParseOrigin"
  - "docs/THREAT_MODEL.md, the Accepted risks table"
  - "Makefile, the dev-server target"
---

`ParseOrigin` in `source/app/daemon/internal/factory/server.go` admits `http` on a loopback host, so
the ID token goes to whatever holds that port; `docs/THREAT_MODEL.md` accepts this for local
development. `gmake dev-server` passes no `--ip` in the `Makefile`, and wrangler 4.177.0 then binds
every address `localhost` resolves to or exits (run on Linux with two IPv4 addresses, not on macOS).
