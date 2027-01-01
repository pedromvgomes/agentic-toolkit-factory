---
description: The closed menu bar panel reads nothing and holds nothing it read; it reads again when the shell says it is shown.
---

# Read and hold nothing in the menu bar panel while it is closed

The page outlives each closing, and what it held may not be this person's to see at the next opening, such as after a sign-out.

## Applies to

Code in `source/app/ui/src/panel/`. State and reads belong under what `Panel` drops on `hiddenEvent`, and nothing is
read on mount in the shell unless `window.factoryPanelShown` is set.

## Example

A query goes in `Content`, inside the `ApiProvider`, never above it or in a module-level store.
