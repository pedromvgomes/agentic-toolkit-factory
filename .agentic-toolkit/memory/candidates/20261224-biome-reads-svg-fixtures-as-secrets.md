---
about: "lydite's Biome run flags inline SVG fixture strings as secrets"
saw:
  - source/brand/test/svg.test.ts
  - .lydite/components.yml
---

The `brand` component in `.lydite/components.yml` puts its tests through Biome, whose
`lint/security/noSecrets` fails on some string literals that mix markup, escapes and hex colours.
`source/brand/test/svg.test.ts` builds such fixtures from named constants (`ink`, `offPalette`,
`noBreakSpace`), a `cdata()` helper and `String.raw`, so the rule passes with no suppression.
