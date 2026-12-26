# app-ui

The Mac app's web UI: React on [vipengele](https://github.com/vipengele/react)'s components, built
with Vite. The colours come from [`source/brand/palette.json`](../../brand/README.md), imported and
never copied. The package is private and needs Node 24.15 or later.

## Run it

```bash
npm ci
npm run dev       # serves the page and reloads it on a change
npm test          # unit tests, in jsdom
npx tsc --noEmit
npm run build     # writes dist/
```

jsdom lays nothing out and works out no colour or size, so no unit test checks one.
`src/vitest.setup.ts` stands in for what the components call and jsdom lacks.
