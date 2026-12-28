---
about: "Why closing a full-screen window hides the whole Mac app instead of leaving full screen first"
saw:
  - source/app/shell/src/main.rs
---

`close` in `source/app/shell/src/main.rs` calls `AppHandle::hide` while the window is full screen. Two
designs that left full screen first and hid the window at the end of the animation were tried and
dropped: each kept a "hide is due" flag that an ignored or failed transition left set, so the window
either could not be closed or hid by itself much later.

tao 0.38.0 is why the end of an exit cannot be read from the window: `set_fullscreen(None)` makes
`is_fullscreen` false before the animation starts, a request made during a transition is only queued,
and `windowDidFailToExitFullScreen` is not handled. `is_fullscreen` covers both animations only while
nothing in the app calls `set_fullscreen`.
