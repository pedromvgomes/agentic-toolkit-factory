---
description: Keep the mock daemon's `stationOf` in step with the web UI's `entryOf`, so an item's work stands where the sidebar counts it.
---
# Place an inbox item's work at the station that matches the sidebar entry counting it

The mock daemon (Go) and the web UI (TypeScript) each map an item to a place, and the floor shows both. When
they differ, a station's crates contradict its caption and the sidebar's count.

## Applies to

`stationOf` in `source/app/daemon/internal/mock/stations.go`, `entryOf` in `source/app/ui/src/window/counts.ts`
and `addresses` in `source/app/ui/src/screens/floor/captions.ts`. A new item type or a moved one changes them together.

## Example

An item `entryOf` counts at `/stopped-items` stands at the `build` station.
