---
name: floor-focus-restore-only-on-floor-render
kind: gotcha
description: The floor moves focus back after a focused element is removed only when Floor itself renders, and relies on React dropping blur raised during a commit.
anchors:
  - path: source/app/ui/src/screens/floor/floor.tsx
    blob: 456b09089b88
confidence: verified
---

`Floor` keeps the focused element in a ref (`source/app/ui/src/screens/floor/floor.tsx:40`, set at
`floor.tsx:80-82`). A layout effect with no dependencies moves focus to "New work" once that element
is disconnected and focus is on body (`floor.tsx:54-58`). The effect belongs to `Floor`, so a
removal caused only by a child's own re-render does not run it (`floor.tsx:54`).

The ref survives the removal because Chrome's blur on a removed element is raised while React is
updating the page, when React handles no events (comment at `floor.tsx:64-66`). `onBlur` forgets the
element only when it is no longer the active one (`floor.tsx:67-69`).
