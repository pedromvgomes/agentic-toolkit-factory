/**
 * A `#rrggbb` colour as the `oklch()` literal the library's colour functions read.
 *
 * CSS can convert by itself, with `oklch(from <hex> l c h)`, but Chromium drops the hue of a colour
 * with as little chroma as the Factory's greys, which then paint pink.
 */
export function oklch(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const byte = parseInt(hex.slice(at, at + 2), 16)
    const channel = byte / 255
    // sRGB is linear up to 0.04045, and 10 is the last byte below it.
    return byte <= 10 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]

  // Björn Ottosson's matrices from linear sRGB to OKLab.
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const lightness = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
  const greenRed = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const blueYellow = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s

  const chroma = Math.hypot(greenRed, blueYellow)
  const hue = (Math.atan2(blueYellow, greenRed) * (180 / Math.PI) + 360) % 360
  return `oklch(${[lightness, chroma, hue].map((value) => Number(value.toFixed(5))).join(' ')})`
}
