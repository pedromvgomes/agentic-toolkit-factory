---
name: session-route-only-called-from-app-page
kind: invariant
description: Only tauri-host.ts calls /daemon/v1/session, GET before POST, which keeps two odd sign-in paths unreachable.
anchors:
  - path: source/app/ui/src/host/*.ts
    matches:
      - path: source/app/ui/src/host/browser-host.test.ts
        blob: 49e799e03447
      - path: source/app/ui/src/host/browser-host.ts
        blob: 9a2e44d19e61
      - path: source/app/ui/src/host/host.ts
        blob: cf7758a69f64
      - path: source/app/ui/src/host/index.ts
        blob: 792ce08e2e39
      - path: source/app/ui/src/host/mock-inbox.ts
        blob: 9534b3601c7c
      - path: source/app/ui/src/host/tauri-host.ts
        blob: bc6f56e7d1d5
  - path: source/app/ui/src/app.tsx
    blob: 0b8b0de519d8
  - path: source/app/daemon/internal/factory/google.go
    blob: 9096474b1803
confidence: verified
---

The only shipped caller of `/daemon/v1/session` is `source/app/ui/src/host/tauri-host.ts:29`. The page reads
state (a GET, `tauri-host.ts:52`) before the sign-in screen can POST, and DELETE comes only from a signed-in
state. So two paths are not reached by the app: a first-ever POST reading the Keychain twice (`load`, then
`restore`, `source/app/daemon/internal/factory/google.go:441-448`), and a sign-out with an unread Keychain,
which removes the token without revoking it (`google.go:579-621`). A new caller makes them reachable.
