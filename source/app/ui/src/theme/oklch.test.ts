import { expect, test } from 'vitest'
import { oklch } from './oklch.ts'

test('a hex colour is converted to oklch', () => {
  expect(oklch('#000000')).toBe('oklch(0 0 0)')
  // The last grey on the linear part of sRGB.
  expect(oklch('#0a0a0a')).toMatch(/^oklch\(0\.14479 /)
})

// The published oklch values of the sRGB primaries.
test.each([
  { hex: '#ff0000', published: [0.62796, 0.25768, 29.234] },
  { hex: '#00ff00', published: [0.86644, 0.29483, 142.495] },
  { hex: '#0000ff', published: [0.45201, 0.31321, 264.052] },
])('$hex has its published oklch value', ({ hex, published }) => {
  const [lightness, chroma, hue] = oklch(hex).slice(6, -1).split(' ').map(Number)

  expect(lightness).toBeCloseTo(published[0] as number, 3)
  expect(chroma).toBeCloseTo(published[1] as number, 3)
  expect(hue).toBeCloseTo(published[2] as number, 1)
})
