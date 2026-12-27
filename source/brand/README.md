# brand

The Factory's icon, a factory roof with two orange eyes. The SVGs in `svg/` are the source of
truth, `palette.json` holds the colours, and `npm run render` draws the PNGs that `renders.json`
names. Nobody edits a PNG by hand. The package is private and needs Node 24.2 or later.

## Which drawing is for what

- `mark.svg` / `mark-on-dark.svg`: 48 px and up, light / dark backgrounds.
- `mark-small.svg`: 32 px and down.
- `mark-one-colour.svg`: menu bar template and notifications.
- `app-icon.svg`: Mac app icon (824 of 1024).
- `favicon.svg`: web icon at 32 px and up. `favicon-16.svg`: 16 px only, also for the Mac icon at
  16 px.
- `icon-composer-1-building.svg`, `icon-composer-2-pupils.svg`: back and front layers the
  maintainer imports into Apple's Icon Composer, with background `#1f282d`.
- On Android the artwork stays inside the central 66 of 108 dp.

## Colours

`palette.json` names each colour by its one meaning, with its value on light backgrounds and, where it
has one, on dark ones. Two names may share a value, so changing one leaves the other as it is.

- Orange needs the maintainer, and nothing else.
- Graphite and paper carry text, links, running work, progress and usage bars, and notices.
- Green is ready or done.
- Red is stopped or failed. `redCrate` is red on crates.
- Greys are quiet text (`greyText`), borders (`greyBorder`), lines (`greyLine`), and the sidebar
  and the bar over the sign-in screen (`greySidebar`).
- Surfaces are the page (`page`); the sign-in screen, side panels and the foot of a menu
  (`panel`); buttons and fields (`control`); and the current entry of the sidebar (`selected`).
- `template` is for the one-colour mark.

There is no blue and no amber. A state always has a symbol and words too, never colour alone.

An SVG holds only the plain shapes `tools/svg-allowlist.ts` allows, and every `path` and `rect`
has a `fill` from the palette.

## Adding a render entry

Add `{ "svg", "size", "out" }` to `renders.json`: a file name in `svg/`, the side of the square PNG
in pixels, and the output path relative to the repository root. Run `npm run render` and commit the
PNG with `renders.json` and `png-sources.json`. For an opaque or full-bleed picture, use an SVG
with a background `<rect>`.

The command leaves a PNG alone while its SVG, bytes and size match `png-sources.json`. To force a
redraw, delete the PNG and run the command. After removing an entry, run the command and delete the
PNG by hand.

## What CI checks

`npm test` and `tsc --noEmit`. The tests check every SVG against the allowlist and fail when
`png-sources.json` and `renders.json` differ, an SVG has changed, a PNG is edited or missing, or a
PNG's size is not its entry's. They compare no pixels, because drawing differs between platforms.

## Pictures each front end needs

Each front end adds its own entries, and makes any `.ico`, `.icns` or Android resource files
itself.

| For | Files |
|---|---|
| Mac app | `AppIcon.icns`, and the `AppIcon.iconset` sizes from 16 to 1024 px |
| Mac menu bar | one-colour template at 18 and 36 px |
| Web | `favicon.ico` (16, 32 and 48 px), Apple touch icon 180 px, 192 and 512 px, and a 512 px maskable one |
| Android | adaptive icon with a background, a foreground and a one-colour layer, the notification icon, and 512 px for the store |
