# The services run as containers on k3s

## Context

The three services of [ADR 0029](0029-the-server-is-three-services.md) are Go programs, each with a
PostgreSQL database, that hold WebSockets open and call each other. They serve one person, who has
servers of their own.

## Decision

The services run as containers on k3s on the maintainer's own servers.

This amends [ADR 0012](0012-the-worker-deploys-from-a-toleo-release.md): nothing of the server is
deployed to Cloudflare Workers. Only the maintainer starts a deploy, as
[ADR 0028](0028-the-server-is-go.md) keeps. What a deploy starts from and what runs it are not decided
here.

## Rejected alternatives

**Google Cloud Run.** It needs a load balancer to answer on a domain of one's own, and leaves several
services to run beside the programs.

**Cloudflare Workers.** The server is Go, and a limit of Workers calls for a further service,
`github-sync`, whose only job is to get round it.

## Consequences

- The maintainer runs the servers, the databases and the ingress, and answers for their updates and
  backups.
- How the services are routed to and which may call which is configuration in `vipengele/infra`, not
  in this repository.
