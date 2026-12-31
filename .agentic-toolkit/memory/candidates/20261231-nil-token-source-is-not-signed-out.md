---
about: "A nil token source in the daemon does not mean that nobody is signed in"
saw:
  - "source/app/daemon/internal/factory/google.go"
---

`Google.Source` is also nil while a stored sign-in could not be read from the Keychain. Code that clears
state at sign-out asks `Unread` first, as `Inbox.Read` does (`source/app/daemon/internal/factory/inbox.go`,
`source/app/daemon/internal/factory/google.go`).
