---
about: "CSS `oklch(from <hex> l c h)` paints the palette's greys pink in Chromium"
saw:
  - source/app/ui/src/theme/oklch.ts
  - source/app/ui/src/theme/factory-theme.ts
---

Chromium drops the hue of a colour with very little chroma, so a relative colour made from a grey such
as `#1f282d` paints pinkish. `source/app/ui/src/theme/oklch.ts` converts the palette to literal
`oklch()` values in code for that reason, and `factory-theme.ts` uses it for every colour.
