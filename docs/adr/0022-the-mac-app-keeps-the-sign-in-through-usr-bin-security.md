# The Mac app keeps the sign-in through /usr/bin/security

## Context

The daemon keeps the maintainer's Google refresh token in the macOS Keychain (ADR 0016). The app is
signed ad hoc, with no Apple team (ADR 0017), and updates itself (ADR 0020). Reports on Apple's developer
forum say that the Keychain then ties an item to the exact build that wrote it, so each update would ask
the maintainer to allow the read, with the daemon signed out until they do.

## Decision

The daemon writes and reads the item through `/usr/bin/security`, by way of `go.vipengele.org/keychain`.
The secret goes to `security` on standard input, never as an argument.

## Rejected alternatives

**The Keychain API from the daemon.** Other programs would need the maintainer's consent to read the
token, at the price of a prompt after every update.

**Signing with a certificate of the Factory's own.** By the same reports it does not stop the prompt
without an Apple team.

## Consequences

Every program that runs as the maintainer can read the refresh token without a prompt, and with it call
the Factory as them until the grant is revoked.
