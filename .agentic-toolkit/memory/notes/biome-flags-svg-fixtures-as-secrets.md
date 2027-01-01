---
name: biome-flags-svg-fixtures-as-secrets
kind: gotcha
description: lydite's Biome noSecrets rule flags inline SVG fixture strings; build them from named constants and String.raw.
anchors:
  - path: source/brand/test/svg.test.ts
    blob: 69887db1d272
confidence: suspect
---

Biome's `lint/security/noSecrets`, run by lydite on the `brand` component, fails on some string literals
that mix markup, escapes and hex colours. `source/brand/test/svg.test.ts` builds its fixtures from named
constants (`ink`, `offPalette`, `noBreakSpace`), a `cdata()` helper and `String.raw`, so the rule passes
with no suppression. The failure itself was not reproduced during curation.
