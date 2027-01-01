import { createTheme } from '@vipengele/react-tokens'
import palette from '../../../../brand/palette.json' with { type: 'json' }
import { oklch } from './oklch.ts'

const lightDark = (colour: { light: string; dark: string }) =>
  `light-dark(${oklch(colour.light)}, ${oklch(colour.dark)})`

const { graphite, orange, red, redCrate, green, page } = palette
const seeds = { accent: graphite, warning: orange, danger: red, success: green, info: graphite, ink: graphite, surface: page }

// The library derives each dark value from the light one. The palette has its own.
const darkValues = Object.fromEntries(
  Object.entries(seeds).map(([name, colour]) => [`--vpg-${name}-dark`, oklch(colour.dark)]),
)

export const factoryTheme = createTheme(
  {
    ...Object.fromEntries(Object.entries(seeds).map(([name, colour]) => [name, oklch(colour.light)])),
    fontSans: 'Barlow, ui-sans-serif, system-ui, sans-serif',
  },
  {
    ...darkValues,
    '--vpg-surface-raised': lightDark(palette.control),
    '--vpg-surface-sunken': lightDark(palette.panel),
    // The tint behind a hovered or selected row. The library derives it for a mid-lightness accent, and
    // from graphite it comes out a mid grey that text does not read on.
    '--vpg-accent-wash': lightDark(palette.panel),
    '--vpg-border': lightDark(palette.greyLine),
    '--vpg-border-strong': lightDark(palette.greyBorder),
    '--vpg-ink-muted': lightDark(palette.greyText),
    '--vpg-ink-subtle': lightDark(palette.greyText),
    // Colours the library has no variable for, for the parts of the window that set its variables.
    '--vpg-factory-sidebar': lightDark(palette.greySidebar),
    '--vpg-factory-selected': lightDark(palette.selected),
    // The band the crates stand on is dark in both appearances, so what stands on it takes the dark colours.
    '--vpg-factory-band': oklch(graphite.light),
    '--vpg-factory-crate-waiting': oklch(orange.dark),
    '--vpg-factory-crate-running': oklch(graphite.dark),
    '--vpg-factory-crate-ready': oklch(green.dark),
    '--vpg-factory-crate-stopped': oklch(redCrate.dark),
    '--vpg-factory-crate-outline': oklch(palette.greyBorder.light),
    // The orange button is the same in light and in dark.
    '--vpg-factory-orange': oklch(orange.light),
    '--vpg-factory-orange-contrast': oklch(page.light),
  },
)
