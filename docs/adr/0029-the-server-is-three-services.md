# The server is three services

## Context

The Factory's server reads and writes GitHub, queues and runs sessions, and tells the apps what
happens. [ADR 0028](0028-the-server-is-go.md) makes it one Go module with the programs `api`,
`github-sync` and `sessions`. Each part needs a boundary, a store and a way to call the others before
the parts are built apart.

## Decision

The server is three services, each a program of the Go module.

| Service | Does | Stores, in its own PostgreSQL database | Reached from outside by |
|---|---|---|---|
| `api` | Reads and writes GitHub, takes its webhooks, decides what may run | The covered repositories and their settings | The apps, GitHub's webhooks |
| `sessions` | The queue, how many run at once, starting and stopping cloud sessions, the conversation, results | Everything about a session | The apps, the sessions' hooks, the MCP connector |
| `notifications` | Delivers everything the apps are told: the change signal and the push | Phones, notification kinds, quiet hours, what was sent | The apps |

The services share no database. `api` stores only what GitHub cannot hold.

This amends [ADR 0028](0028-the-server-is-go.md), whose programs are `api`, `sessions` and
`notifications`, and [ADR 0011](0011-the-worker-is-layered-and-reusable-code-comes-from-vipengele.md),
whose layers hold inside each of these three. `github-sync` is dropped: it exists only because of a
limit of Cloudflare Workers, which the server does not run on
([ADR 0030](0030-the-services-run-as-containers-on-k3s.md)).

### Calls

- `api` calls `sessions`. `api` and `sessions` call `notifications`, which calls neither. There is no
  event broker.
- `sessions` knows nothing about GitHub and holds no key for it. It gets the kind of work, the name,
  the instructions and the references to show, as plain text. `notifications` knows nothing about
  GitHub or sessions.
- A call from `api` to `sessions` is part of the request that causes it. If it fails, the request
  fails and the caller tries again. Adding is a `PUT` and removing a `DELETE`, so a repeat is safe.
- A publish to `notifications` never fails the request that causes it
  ([ADR 0035](0035-the-apps-hold-two-websockets-and-notifications-delivers.md)).
- `api` compares the queue with GitHub every few minutes.

### Routes

The apps use one host, and every path starts `/factory/v1`, where
[ADR 0010](0010-the-rest-api-is-an-openapi-contract.md) has `/api/v<N>/`. The version is in the path,
and there are no version routes. The cluster's ingress sends each request to its service, so moving a
route changes nothing in an app. The cluster's configuration, in `vipengele/infra`, sets each route
public or internal by method and path, so one path can take an internal `PUT` and a public `GET`.

Routes are REST resources ([ADR 0015](0015-the-rest-api-is-shaped-by-resources.md)): a path names a
resource and never an action, and a property or a status is changed with `PATCH` on its resource.

In the tables `{item}` is `{owner}/{name}/{number}`. A route is public unless marked internal.

| `api` | Does |
|---|---|
| `POST /work-orders` | Creates a work order |
| `GET /inbox`, `GET /summary` | What needs you; totals and the work at each station |
| `GET /repositories` (`?covered=false` for the candidates) | Lists repositories |
| `PUT`, `DELETE /repositories/{owner}/{name}` | Covers one or sets its automatic pick-up; stops covering it |
| `GET /backlog`, `GET /backlog/{item}` | The open tree; one item's text |
| `PATCH /backlog/{item}` | Status needs_information with a note, or closed |
| `POST /pull-requests` | Opens one for a Backlog item with what is committed |
| `GET /pull-requests`, `/{item}`, `/{item}/files`, `/{item}/findings`, `/{item}/reviews` | Pull requests, files, findings and threads, review history |
| `POST /pull-requests/{item}/findings/{findingId}/replies` | Replies on a thread |
| `PATCH /pull-requests/{item}/findings/{findingId}`, `.../findings` | Sets resolved, accepted_risk or false_positive, on one or several |
| `POST /pull-requests/{item}/reviews` | An approval, or a clearance of a referral |
| `PATCH /pull-requests/{item}` | Status merged, closed, held or open |
| `GET /deferred-findings`, `PATCH /deferred-findings/{item}` | Lists the open ones; accepts one |

| `sessions` | Does |
|---|---|
| `PUT /sessions/{id}` (internal, `api` only) | Queues a session for a work order |
| `DELETE /sessions/{id}` (internal, `api` only) | Removes one that has not started |
| `GET /sessions`, `/sessions/{id}`, `/sessions/{id}/transcript` | Sessions, one with its result, what it said and did |
| `PATCH /sessions/{id}` | Status cancelled, or whether a paused one goes on by itself |
| `GET /sessions/dispatch`, `PATCH /sessions/dispatch` | Slots, leases and pauses; pauses or resumes every new start |

| `notifications` | Does |
|---|---|
| `GET /notifications` (WebSocket) | Says that something changed |
| `GET /notifications/settings`, `PATCH /notifications/settings` | Kinds and quiet hours |
| `PUT`, `DELETE /devices/{deviceId}` | Registers or removes a phone |
| `PUT`, `DELETE /notifications/{id}` (internal, `api` and `sessions`) | Sends or settles a notification |
| `POST /notifications` (internal, `api` and `sessions`) | Tells open apps to read again |

The conversation WebSocket and the session hooks are under `/factory/v1/sessions/`. Their exact
paths, and those of the MCP connector and GitHub's webhook, are decided with what serves them. The
REST contract holds no `github/*` route, no version route and no question or mock-picture route.

### Work orders and sessions

A work order is the one way to ask the Factory for work: `POST /factory/v1/work-orders`, with its type
(planning, detailing, implementing, fixing or reviewing), its target (the issue or pull request,
absent when planning something new) and the details that type needs. `api` checks it, stores no work
order, and creates the session. A blocked item waits on GitHub and gets its session once unblocked.
Nothing unqueues a blocked item: setting it to needs_information is the way out.

A run is a session, in routes, code and documents. `Session` and `Work order` are shared terms, so
agentic-toolkit's `CONTEXT.md` defines them first and this repository copies them.

`api` chooses a session's id, `<type>-<hash>`: the hash is of the target link, or of the details when
there is no target. A retry gives the same id, so nothing starts twice. Once that session has ended,
asking again for the same work takes the next suffix, `<type>-<hash>-2`. The apps choose no id.

Only `api` creates or removes a session. The apps read, stop and pause sessions and hold the
conversation on public routes.

- Adding a session with the same content again gives the same answer, and other content under the
  same id is 409 `id_conflict`.
- Removing takes out only a session that has not started. One that has is 409 `session_started` and
  is left running, since only the maintainer ends it. Removing an unknown id succeeds, and a removed
  id can be added again.
- A queued session states its position and what holds it
  ([ADR 0027](0027-the-server-states-why-a-queued-execution-waits.md)).

The calls between services are two OpenAPI contracts of their own, `contracts/sessions-api/` and
`contracts/notifications-api/`, each with a Go module that embeds it. An invalid request is 400 in
both. A refusal passed on to an app is never `403 forbidden`, which the Mac app's daemon reads as a
disallowed account.

### Who may call

All three services accept the same Google sign-in on what the apps reach
([ADR 0005](0005-people-sign-in-with-google-and-callers-sign-webhooks.md)). The hooks, the MCP
connector and GitHub's webhook have no such sign-in, and what serves them decides how each is checked.

Internal routes rely on the cluster's mesh to refuse other callers: `vipengele/infra` gives each
service public and internal routes and names which services may call the internal ones. The services
check no credential of their own, which is an accepted risk in the
[threat model](../THREAT_MODEL.md#accepted-risks). The services are to authenticate each other with
OAuth2 JWT bearer tokens from pod identity. Each client takes its `http.Client` from its caller, so
adding the token changes no contract.

### How `sessions` recognises `api`

`api` reads sessions with `GET /factory/v1/sessions` and `GET /factory/v1/sessions/{id}`, for the
inbox and its periodic check, and has no Google sign-in to send. `sessions` tells it from an app by
the address the request arrives on. It listens on two:

- The **public address** is the one the ingress routes to. It serves what is reached from outside, and
  each of its REST routes needs the Google sign-in. It serves no `PUT` or `DELETE` of a session.
- The **internal address** is never routed by the ingress, and the mesh lets only `api` reach it. It
  serves `contracts/sessions-api/`, which is the `PUT` and `DELETE` of a session and the two `GET`s
  that `api` reads, and asks for no credential.

Nothing in a request makes the public address treat it as `api`'s, whatever headers it carries or
lacks.

## Rejected alternatives

**A header that the mesh or the ingress sets to name the caller.** Its name and form depend on the
mesh, and a header that a route in does not strip lets anybody be `api`.

**Answering a `GET` with no token on the public address.** Anybody who reaches the ingress would read
every session.

**A second path for `api`'s reads.** One thing would have two routes
([ADR 0015](0015-the-rest-api-is-shaped-by-resources.md)).

**A shared secret or a credential of `api`'s own.** It is a secret to issue, keep and rotate for a
call the mesh already restricts, ahead of pod identity.

**A check of the caller inside each service.** Without an identity that the cluster issues, each
service would need a credential of its own, as above.

**An event broker between the services.** It is one more service to run, for calls that all go one
way.

## Consequences

- The ingress and the mesh are what keep the internal routes closed. Whatever reaches the internal
  address of `sessions` can add, remove and read sessions, so the cluster's configuration names that
  address apart from the public one.
- A route moves between services without a change in an app, as long as its path stays.
- A client of `contracts/sessions-api/` is given the internal address.
