---
about: "@vipengele/react-ui limits the window works around: Menu, modal Popover, ConfirmDialog focus"
saw:
  - "source/app/ui/src/window/repository-choice.tsx"
  - "source/app/ui/src/screens/repositories/change-repository.tsx"
---
In `@vipengele/react-ui` 1.0.0, `Menu` throws on a child that is not a row, so a menu with text under
its rows is a `Popover` with `Checkbox`es (source/app/ui/src/window/repository-choice.tsx). A modal
`Popover` panel gets no accessible name, so it is `modal={false}` around a named `role="dialog"`.
`ConfirmDialog` disables its confirm button while it waits, which drops focus out of the dialog, so a
refused action has to focus a button again (source/app/ui/src/screens/repositories/change-repository.tsx).
