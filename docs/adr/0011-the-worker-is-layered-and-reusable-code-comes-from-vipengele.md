# The Worker is layered, and its reusable code comes from vipengele

## Context

The Worker serves many domains: repositories, pull requests, merging, the backlog, what needs the
maintainer, notifications, stopped items and findings. Without a fixed shape, routes reach into
tables and into GitHub directly, and no part can change alone.

## Decision

`source/server/worker` is TypeScript on Cloudflare Workers, in layers:

- A **controller** handles a route and calls a service.
- A **service** belongs to one domain. It uses that domain's repositories and gateways, and other
  services.
- A **repository** reads and writes that domain's tables. No other domain touches them.
- A **gateway** reaches GitHub, R2, containers or sessions. A controller never calls one.

CI fails on an import that crosses a layer or a domain.

The Worker uses no web framework: its routes are typed from the generated contract types, so a
route without a controller does not compile.

Code that another project could use is a library from `vipengele/typescript` for TypeScript and
`vipengele/go` for Go, including the router, the refusal of off-contract requests and the HTTP
clients and servers. A missing one is built there first.

The source tree groups projects by where they run: `source/app/` holds the macOS app's `ui` and
`daemon`, and `source/server/` holds the `worker` and the container `daemon`. Both daemons are Go.
`source/factory/`, the `agtk-factory` command, stands on its own.

## Rejected alternatives

**A framework such as Hono.** It declares the routes a second time beside the contract.

**A router inside the Worker, moved to vipengele later.** It saves a dependency on another
repository's release, at the price of a library that grows against one consumer.

## Consequences

- Work on the Worker can wait for a release in `vipengele`.
