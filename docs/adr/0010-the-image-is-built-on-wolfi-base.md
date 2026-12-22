# The image is built on wolfi-base

## Context

The image is pulled and started for every Execution, so it should be no larger than the work
needs. The work needs a shell (Claude Code runs commands through bash), `git`, Node, the Go
toolchain and a C compiler with libc headers, because `go test -race` uses cgo.

## Decision

The image is built on `wolfi-base`, pinned by digest: a minimal glibc distribution with a shell
and a package manager. Tools that publish release binaries are installed from them, verified
against the checksum in the bill of materials; the rest come from `apk` at pinned versions.

The sandbox shim's version equals the version of the `@cloudflare/sandbox` package the Worker
depends on.

## Rejected alternatives

**Distroless static.** About 2 MB, with no libc, shell or package manager. Everything the work
needs would be copied in by hand from another image, ending no smaller, with an operating system
that no scanner or version check can read.

**Alpine.** A few megabytes smaller than `wolfi-base`, but its libc is musl, on which Go does not
test or support the race detector.

**Debian slim.** Officially supported by every tool in the image and rebuildable from a package
snapshot, but several times the size of `wolfi-base`.

## Consequences

- Wolfi removes old package versions after some months, so an old bill of materials stops being
  buildable. The published image remains, under its digest.
- Claude Code does not list Wolfi as a supported distribution, so CI runs it in the built image.
