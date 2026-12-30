# The Worker deploys from a toleo release

## Context

The Worker holds the Factory's credentials, and the repository also ships `agtk-factory` as
released binaries. Something has to decide when a change to the Worker reaches production.

## Decision

The Worker is a toleo module with its own version and tags, and only a release of it can be
deployed: merging the release pull request tags it, and the maintainer then dispatches
`deploy_workers.yml` with that tag, which deploys the tagged commit. Neither merging to the default
branch nor releasing deploys anything. The Worker reports the version it was released as.

## Rejected alternatives

**Deploy on every merge to the default branch.** A monorepo in which one project ships on merge
and another on release gives two meanings to "merged", and dependency updates that merge
themselves would reach production with nobody reading them.

**Deploy from toleo's ship stage.** Merging the release pull request would deploy by itself.
Releasing and reaching production stay two acts of the maintainer's.

**gt's `cd` stage.** It starts from a `v*.*.*` tag, which is the tag shape of `agtk-factory`, and
would deploy the Worker on the CLI's releases.

## Consequences

- A merged change is not live until a person merges a release pull request and then dispatches the
  deploy, dependency updates included.
- A release can stay undeployed, so the latest tag does not say what runs; the version the Worker
  reports does.
- A change outside the Worker's directory, a contract included, releases nothing by itself.
- A deploy can be run again from the same tag, so it has to be safe to repeat, and an older
  version is never deployed over a newer one.
