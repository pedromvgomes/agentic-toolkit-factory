import { createTheme } from '@vipengele/react-tokens'
import { expect, test } from 'vitest'
import palette from '../../../../brand/palette.json' with { type: 'json' }
import { factoryTheme } from './factory-theme.ts'
import { oklch } from './oklch.ts'

const paletteColours = new Set(
  Object.values(palette)
    .flatMap((colour) => ('dark' in colour ? [colour.light, colour.dark] : [colour.light]))
    .map(oklch),
)

// Everything the theme states that the library's own theme does not, apart from type.
const libraryTheme = createTheme()
const given = Object.entries(factoryTheme).filter(
  ([name, value]) => !name.startsWith('--vpg-font-') && value !== libraryTheme[name as `--vpg-${string}`],
)

test('every colour given to the theme comes from the palette', () => {
  for (const [name, value] of given) {
    const colours = /^light-dark\((oklch\([^()]*\)), (oklch\([^()]*\))\)$/.exec(value)?.slice(1) ?? [value]

    for (const colour of colours) expect(paletteColours, name).toContain(colour)
  }
})

test('no seed colour or dark value is left to the library', () => {
  const names = given.map(([name]) => name)

  for (const seed of ['accent', 'danger', 'success', 'warning', 'info', 'ink', 'surface']) {
    expect(names).toContain(`--vpg-${seed}-light`)
    expect(names).toContain(`--vpg-${seed}-dark`)
  }
})
