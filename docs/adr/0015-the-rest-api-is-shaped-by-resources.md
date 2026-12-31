# The REST API is shaped by resources, not by screens

## Context

The contract of [ADR 0010](0010-the-rest-api-is-an-openapi-contract.md) is read by the macOS app,
the Android app and other clients. A route or field drawn from one screen ties every client to
that screen's layout, and gives one thing two names and two sets of routes.

## Decision

A route names a resource, and a thing has one resource. State is a filter or a field of it, never
a second resource: a stopped item is a Backlog item, and a ready or merged pull request is a pull
request. An answer holds no screen name and no field that only lays out a screen.

Two answers span resources on purpose: the inbox, because deciding what needs the maintainer and
in what order is the Worker's job, and the summary, which holds current totals and the crates at
each station, so that every client counts the same way and none decides where a piece of work
stands.

## Rejected alternatives

**A route for each screen.** One request per screen, at the price of the same thing being read and
changed through several routes, and every client inheriting one app's navigation.

**No computed answers, each client deriving them.** Each client would have to read every page of
every collection to count, and each would order what needs the maintainer its own way.

## Consequences

- A screen may need more than one request.
- A new screen normally needs no new route.
