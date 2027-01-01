---
about: "How the floor restores keyboard focus when the focused element is removed"
saw:
  - "Chrome fires blur on a removed element while it is still connected, and React does not deliver it"
---
`source/app/ui/src/screens/floor/floor.tsx` keeps the focused element in a ref and, in a layout effect, moves focus to
"New work" once that element is disconnected and focus is on body. `relatedTarget` and `isConnected` in `onBlur`
cannot tell removal from a click away; the ref survives only because React drops blur raised during a commit.
The effect runs only when `Floor` itself renders.
