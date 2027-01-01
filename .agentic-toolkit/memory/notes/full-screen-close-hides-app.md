---
name: full-screen-close-hides-app
kind: dead-end
description: Leaving full screen and then hiding the window on close was tried twice and dropped; close hides the whole app instead.
anchors:
  - path: source/app/shell/src/main.rs
    blob: 92627f563155
confidence: suspect
---

`close` calls `AppHandle::hide` while the window is full screen (`source/app/shell/src/main.rs:228-235`).
Two designs that left full screen first and hid the window at the end of the animation were dropped: each
kept a "hide is due" flag that an ignored or failed transition left set, so the window could not be closed
or hid by itself much later.

The end of an exit cannot be read from the window with tao 0.38.0: `set_fullscreen(None)` makes
`is_fullscreen` false before the animation starts, a request made during a transition is only queued, and
`windowDidFailToExitFullScreen` is not handled. `is_fullscreen` covers both animations only while nothing in
the app calls `set_fullscreen` (`main.rs:226-227`). The history and tao's behaviour were not re-checked.
