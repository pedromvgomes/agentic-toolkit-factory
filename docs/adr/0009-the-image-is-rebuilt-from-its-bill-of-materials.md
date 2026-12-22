# The image is rebuilt from its bill of materials

## Context

Every Execution's container runs the same image, which carries the tools the steps call, among
them `agtk` and `lydite`. Those tools release on their own schedule, and an Execution that needs
a fix in one must run the image that has it.

A tool installed when the container starts is fetched from the network on every Execution, so
the Execution depends on a download it did not choose and cannot be reproduced from its record.

## Decision

The image is rebuilt and never installed into at run time. A bill of materials in the repository
pins every tool and the base image, and one job is what moves those pins. It runs once a week, and
whenever a person triggers it, which is how a release that cannot wait is picked up. It opens a
pull request that updates the bill of materials, and merging it builds the image and publishes it
to Cloudflare's managed registry. A change to the Factory's binary builds and publishes the image
too.

The pull request is opened by the repository's automation GitHub App, so CI runs on it without
anyone approving the run.

Each Execution records the image digest and the tool versions it ran with.

## Rejected alternatives

**Installing the tools when an Execution starts.** The start depends on a download, two
Executions of the same definition can run different tool versions, and a run cannot be tied to
what it executed.

**Checking for `agtk` and `lydite` releases every few hours.** A pull request can arrive far more
often than a person reads it, and a release that matters now is one trigger away.

**Moving only `agtk` and `lydite` automatically.** The other tools would stay at whatever
version they entered the image with until someone remembered to edit a pin by hand.

**Publishing to another registry.** Cloudflare starts a container under `durable_object`
scheduling only from a digest-pinned reference in its managed registry.

**Building the image on every release automatically.** A release would reach every Execution
with no one reading the change, where a pull request puts the new version in front of a person
before it is built.

## Consequences

- A new tool release, an `agtk` or `lydite` fix included, reaches Executions after the job's next
  run and a merge: up to a week unless a person triggers the run.
- Publishing needs a Cloudflare API token, held as a secret of a GitHub environment that only the
  default branch can use.
- The digest and tool versions on an Execution identify the image it ran in, so a regression is
  traced to an image change.
- The bill of materials is the one place the tool versions are written.
