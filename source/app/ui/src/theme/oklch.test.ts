import { expect, test } from 'vitest'
import { oklch } from './oklch.ts'

test('a hex colour is converted to oklch', () => {
  expect(oklch('#000000')).toBe('oklch(0 0 0)')

  // The published oklch value of sRGB red.
  const [lightness, chroma, hue] = oklch('#ff0000').slice(6, -1).split(' ').map(Number)
  expect(lightness).toBeCloseTo(0.62796, 3)
  expect(chroma).toBeCloseTo(0.25768, 3)
  expect(hue).toBeCloseTo(29.234, 1)
})
