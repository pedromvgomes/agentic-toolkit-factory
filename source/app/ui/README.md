# app-ui

The Mac app's web UI: React on [vipengele](https://github.com/vipengele/react)'s components, built
with Vite. The colours come from [`source/brand/palette.json`](../../brand/README.md), imported and
not copied, but for the page's colour in `index.html`, which shows before the script runs and which the
browser suite compares with the palette. The package is private. It needs Node 26 or later and pnpm, at the version
`packageManager` in `package.json` names.

## Try it on a Mac

It runs in a browser, Safari included, and needs no account and nothing else running. The commands of this
repository are targets of the `Makefile` at its root, for GNU Make 4.3 or later: `brew install make pnpm`
installs `gmake` and pnpm. At the root of the repository:

```bash
gmake install-app-ui
gmake dev-app-ui
```

Open the address it prints, usually <http://localhost:5173>, and choose "Try it with mock data". "Light or
dark" and "Use mock data" are in Settings. Signing in works only in the Mac app. To see the window of
somebody signed in without mock data, turn mock data off, run this in the browser's console and load the
page again; `localStorage.clear()` goes back to the first start:

```js
localStorage.setItem('factory.signedIn', 'true')
```

## Check it

```bash
gmake test-app-ui           # unit tests, in jsdom
gmake build-app-ui          # type checks, and writes dist/
gmake test-app-ui-browser   # builds, serves and tests the page in Chromium and WebKit
```

jsdom lays nothing out and works out no colour or size, so no unit test checks one.
`src/vitest.setup.ts` stands in for what the components call and jsdom lacks.

In a browser a stand-in takes the place of the Mac app and keeps its state in `localStorage`:
`factory.mockData` (`true` or `false`), `factory.appearance` (`system`, `light` or `dark`) and
`factory.signedIn` (`true`, which the page never writes: a browser test sets it, or a person in the console).

## Browser tests and pictures

The suite in `e2e/` runs on Chromium and on WebKit, the engine of a Mac window. It serves its own
build on `127.0.0.1:4173`, which has to be free. Install the two browsers once, in
this folder:

```bash
pnpm exec playwright install --with-deps chromium webkit
```

`PLAYWRIGHT_CHROMIUM_PATH` names a Chromium that is already installed, whatever its version, and
`--project=chromium` leaves WebKit out. A cloud session has its Chromium at
`/opt/pw-browsers/chromium`:

```bash
PLAYWRIGHT_CHROMIUM_PATH=/opt/pw-browsers/chromium gmake test-app-ui-browser PLAYWRIGHT_FLAGS=--project=chromium
```

CI takes both browsers from Playwright's image.
[`ci-test.yml`](../../../.github/workflows/ci-test.yml) picks the image of the `@playwright/test`
version in `package.json`, so a bump of the package needs no separate bump of the image.
The image is named by a tag, which can be repointed, so CI trusts it with the suite's result and
nothing else: it has no network or credentials, and writes nothing of the checkout but `pictures/`.

Each run writes pictures to `pictures/`, one per screen, appearance and engine, such as
`settings-dark-chromium.png`, at the mockups' size of 1360 by 900 points and twice the pixels. CI
keeps them as the artifact `app-ui-pictures`. Nothing compares them by itself, because fonts draw
differently between machines: open each beside its mockup from the `mockups` branch.

| Pictures | Mockup | What to compare |
|---|---|---|
| `sign-in-light` | [`sign-in.png`](https://github.com/pedromvgomes/agentic-toolkit-factory/blob/3e66df86c086d5f2b37912e3ee067994e36daac6/61-repositories/sign-in.png?raw=true) | the screen |
| `settings-light` | [`settings.png`](https://github.com/pedromvgomes/agentic-toolkit-factory/blob/3e66df86c086d5f2b37912e3ee067994e36daac6/61-repositories/settings.png?raw=true) | "Light or dark" and "Use mock data" |
| `floor-mock-data-light`, `floor-signed-in-light`, `mock-data-panel-light` | [`mock-data.png`](https://github.com/pedromvgomes/agentic-toolkit-factory/blob/3e66df86c086d5f2b37912e3ee067994e36daac6/61-repositories/mock-data.png?raw=true) | the sidebar and the "Mock data" label |
| `floor-mock-data-dark` | [`floor-dark.png`](https://github.com/pedromvgomes/agentic-toolkit-factory/blob/813a08b700cf42489c445072e36f48d7e6dc72c1/62-floor/floor-dark.png?raw=true) | the sidebar and the colours |

No mockup shows the sign-in screen or Settings in dark: they follow the colours of
`source/brand/palette.json`.
