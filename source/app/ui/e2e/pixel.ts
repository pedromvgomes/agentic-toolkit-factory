import type { Locator, Page } from '@playwright/test'

/**
 * The colour painted at a point of the page, as sRGB channels. Engines write a computed colour in
 * different ways, so the pixel is read from a screenshot.
 */
export async function paintedAt(page: Page, x: number, y: number): Promise<number[]> {
  const png = await page.screenshot({ clip: { x, y, width: 1, height: 1 }, scale: 'css' })
  return page.evaluate(async (data) => {
    const image = new Image()
    image.src = `data:image/png;base64,${data}`
    await image.decode()
    const context = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D
    context.drawImage(image, 0, 0)
    return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)]
  }, png.toString('base64'))
}

/** The colour painted just inside the left edge of an element, halfway down, where no text is. */
export async function paintedIn(page: Page, element: Locator): Promise<number[]> {
  const box = await element.boundingBox()
  if (!box) throw new Error('the element is not on the page')
  return paintedAt(page, box.x + 4, box.y + box.height / 2)
}

/** An element's text colour, as sRGB channels. */
export async function textColour(element: Locator): Promise<number[]> {
  return element.evaluate((node) => {
    const context = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D
    context.fillStyle = getComputedStyle(node).color
    context.fillRect(0, 0, 1, 1)
    return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)]
  })
}

export const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16))

/** How far the two colours are apart in the channel where they differ most. */
export const distance = (a: number[], b: number[]) => Math.max(...a.map((channel, at) => Math.abs(channel - (b[at] ?? 0))))
