---
about: "a daemon sign-in test can fail once in a full run"
saw: "gmake ci failed it once; 20 repeats and a rerun of gmake test-app-daemon passed"
---
`TestASignInOpensTheBrowserWhenTheKeychainGivesNone/it_still_cannot_be_read` in
`source/app/daemon/internal/factory/google_test.go` once reported `signed_in` where it wants
`signing_in`, under `-race -shuffle=on` with other packages running. The cause is not known.
