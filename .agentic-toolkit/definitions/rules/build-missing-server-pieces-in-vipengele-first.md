---
description: In source/server, take reusable code from go.vipengele.org and build a missing piece there first.
---

# Take the server's reusable code from `go.vipengele.org`, and build a missing piece there first

A local helper or a third-party package in the server leaves the next program to solve the same problem
again, in its own way (`docs/adr/0028-the-server-is-go.md`).

## Applies to

Go code and `go.mod` dependencies in `source/server/`. The one exception is the Google ID token check with
`github.com/coreos/go-oidc/v3`, until a second program needs it.

## Example

A service's HTTP server comes from `go.vipengele.org/httpserver`, never a router of the server's own.
