---
about: "Why a page behind a @vipengele/react-ui Dialog gets narrower in the Mac app"
saw:
  - source/app/ui/src/window/app-window.css
  - source/app/ui/src/panel/panel.css
---
While a dialog is open, `@vipengele/react-ui` gives `html` `scrollbar-gutter: stable`. A window whose page never
scrolls then narrows and shows an undimmed strip, so `source/app/ui/src/window/app-window.css` and
`source/app/ui/src/panel/panel.css` each set it back to `auto`; a new window with its own root needs the same.
Headless Chromium draws no scrollbar, so `source/app/ui/e2e/repositories.spec.ts` checks the computed style.
