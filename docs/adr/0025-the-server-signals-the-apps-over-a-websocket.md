# The server signals the apps over a WebSocket

An app learns that the inbox changed from a WebSocket that it opens to the server,
`GET /api/v1/inbox/signals` in `contracts/rest-api`, with the ID token of its other requests. A message
says only that something changed: the app takes nothing from its content and reads the inbox again, and
it reads again each time it makes the connection. The server closes the connection when the token it was
opened with expires, so a connection admits its account no longer than a request does.

Google Pub/Sub was rejected: it adds a second service, with credentials of its own to keep on the Mac.
Apple's push service was rejected: it needs a provisioning profile, which the app, signed ad hoc
([ADR 0017](0017-the-mac-app-is-a-tauri-shell-installed-by-script.md)), does not have.

Consequences: the server holds a connection for each app that runs and is signed in. An app that is not
running hears nothing, and on a Mac quitting the app ends the daemon that listens
([ADR 0018](0018-the-tray-app-starts-the-daemon-and-hands-it-a-credential.md)). A message that is lost or
sent twice costs one late or one extra read, never a wrong inbox. A phone can also be pushed to
(`contracts/rest-api/domains/notifications.yaml`).
