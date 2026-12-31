# The Android app is native, in Kotlin with Jetpack Compose

The Android app is an app of its own made for a phone, in Kotlin with Jetpack Compose, not the Mac
app's web UI in an Android shell. It follows Material 3 Expressive, signs in with Android's Credential
Manager and takes notifications, which are all native. The web UI is laid out for a desktop window, so
a shell would share little beyond the API types, and would need a bridge for each of those.

Consequences: the repository has a second toolchain and a second set of API models, and a screen both
apps have is written twice. What both must agree on is answered by the server
([ADR 0015](0015-the-rest-api-is-shaped-by-resources.md)).
