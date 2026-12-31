---
about: "Which calls the Mac app's page makes to /daemon/v1/session, and why the daemon's sign-in states rely on it"
saw:
  - "source/app/ui/src/host/tauri-host.ts"
  - "source/app/ui/src/app.tsx"
  - "source/app/daemon/internal/factory/google.go"
---

`source/app/ui/src/host/tauri-host.ts` is the only shipped caller: `source/app/ui/src/app.tsx` sends
GET before the sign-in screen can POST, and DELETE comes only from the signed-in account row. So
paths in `source/app/daemon/internal/factory/google.go` where a first-ever POST reads the Keychain
twice, or a sign-out with an unread Keychain skips revocation, are not reached by the app. A new
caller of the route makes them reachable.
