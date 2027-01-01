---
name: react-ui-menu-popover-dialog-limits
kind: gotcha
description: "@vipengele/react-ui: Menu throws on non-row children, a modal Popover has no accessible name, ConfirmDialog drops focus while waiting."
anchors:
  - path: source/app/ui/src/window/repository-choice.tsx
    blob: 3e82f33b765f
  - path: source/app/ui/src/screens/repositories/change-repository.tsx
    blob: 18f19980f67f
  - path: source/app/ui/package.json
    blob: 767817b9fbe7
confidence: suspect
---

- `Menu` throws on a child that is not a row, so a menu with text under its rows is a `Popover` with
  `Checkbox`es (`source/app/ui/src/window/repository-choice.tsx:110`).
- A modal `Popover` panel gets no accessible name, so it is `modal={false}` around a named `role="dialog"`
  (`repository-choice.tsx:109-117`).
- `ConfirmDialog` disables its confirm button while waiting, which drops focus out of the dialog, so a
  refused action has to focus a button again (`screens/repositories/change-repository.tsx:23-25`).

Observed on `@vipengele/react-ui` 1.0.0; `source/app/ui/package.json:23` now pins 1.1.0, not re-checked.
