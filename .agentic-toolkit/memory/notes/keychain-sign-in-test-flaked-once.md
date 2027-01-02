---
name: keychain-sign-in-test-flaked-once
kind: gotcha
description: The daemon test 'it still cannot be read' once failed under a full -race -shuffle=on run, cause unknown.
anchors:
  - path: source/app/daemon/internal/factory/google_test.go
    blob: 25b01265a2f8
confidence: suspect
---

`TestASignInOpensTheBrowserWhenTheKeychainGivesNone/it_still_cannot_be_read`
(`source/app/daemon/internal/factory/google_test.go:621-635`) was once seen to report `signed_in`
where it wants `signing_in`, under `-race -shuffle=on` with other packages running. Seen once, not
reproduced here; the cause is not known.
