// Draws the pictures renders.json names from the SVGs in svg/, and records in png-sources.json the
// SVG and the bytes of each, so staleness() tells when a committed PNG is not what the command
// wrote from the committed SVG. Pictures are never compared pixel by pixel, because drawing
// differs between platforms.
// biome-ignore lint/correctness/noNodejsModules: a build tool run by node, never shipped to a browser
import { createHash } from 'node:crypto'
// biome-ignore-start lint/correctness/noNodejsModules: a build tool run by node, never shipped to a browser
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
// biome-ignore-end lint/correctness/noNodejsModules: a build tool run by node, never shipped to a browser
// biome-ignore lint/correctness/noNodejsModules: a build tool run by node, never shipped to a browser
import { dirname, join } from 'node:path'
// biome-ignore lint/correctness/noNodejsModules: a build tool run by node, never shipped to a browser
import { pid } from 'node:process'
// biome-ignore lint/correctness/noNodejsModules: a build tool run by node, never shipped to a browser
import { fileURLToPath } from 'node:url'
import { Resvg } from '@resvg/resvg-js'
import { svgViolations } from './svg-allowlist.ts'

// A file name in svg/, the side of the square PNG in pixels, and the output path relative to the
// repository root.
export type Render = { svg: string; size: number; out: string }
type Source = { svg: string; sha256: string; pngSha256: string }

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

// The width and height a PNG's header declares.
export const pngSize = (png: Buffer) => [png.readUInt32BE(16), png.readUInt32BE(20)] as const

const readRenders = (packageDir: string) =>
  JSON.parse(readFileSync(join(packageDir, 'renders.json'), 'utf8')) as Render[]

const readSources = (packageDir: string) =>
  JSON.parse(readFileSync(join(packageDir, 'png-sources.json'), 'utf8')) as Record<string, Source>

// Draws the SVG text as a square PNG of the given side, and throws when it does not come out square.
export function draw(svg: string, size: number): Buffer {
  const picture = new Resvg(svg, {
    fitTo: { mode: 'width', value: size },
    font: { loadSystemFonts: false },
  }).render()
  if (picture.width !== size || picture.height !== size) {
    throw new Error(`drawn at ${picture.width} x ${picture.height}, not ${size} x ${size}`)
  }
  return picture.asPng()
}

// Reads an SVG and checks it against the allowlist. The returned text is what gets drawn: resvg is
// never handed the file or its bytes, which it could read differently (it inflates gzip). The
// decoder is strict and keeps a byte-order mark, which the allowlist refuses.
function readSvg(path: string) {
  const bytes = readFileSync(path)
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  const problems = svgViolations(text)
  if (problems.length > 0) {
    throw new Error(`${path} departs from the SVG allowlist: ${problems.slice(0, 3).join('; ')}`)
  }
  return { text, sha256: sha256(bytes) }
}

// Writes every file to a temporary sibling before renaming any over its destination, so a failed
// write replaces nothing. The renames follow the map's order.
function writeAll(files: Map<string, Buffer | string>) {
  const staged: [temporary: string, path: string][] = []
  try {
    for (const [path, bytes] of files) {
      mkdirSync(dirname(path), { recursive: true })
      const temporary = `${path}.${pid}.tmp`
      staged.push([temporary, path])
      writeFileSync(temporary, bytes)
    }
  } catch (error) {
    for (const [temporary] of staged) rmSync(temporary, { force: true })
    throw error
  }
  for (const [temporary, path] of staged) renameSync(temporary, path)
}

// Draws the pictures that are out of date and returns the paths written. Every SVG is checked and
// every picture drawn before anything is written. A PNG whose SVG, bytes and size match the list
// is not drawn again, so one machine does not rewrite the pictures made on another.
export function render(packageDir: string, root: string): string[] {
  const svgDir = join(packageDir, 'svg')
  const svgs = new Map(
    readdirSync(svgDir)
      .filter((name) => name.endsWith('.svg'))
      .map((name) => [name, readSvg(join(svgDir, name))]),
  )
  const recorded = readSources(packageDir)
  const sources: [string, Source][] = []
  const files = new Map<string, Buffer | string>()

  for (const { svg, size, out } of readRenders(packageDir)) {
    const source = svgs.get(svg)
    if (!source) throw new Error(`${out}: svg/${svg} does not exist`)
    const path = join(root, out)
    const last = recorded[out]
    if (last?.svg === svg && last.sha256 === source.sha256 && existsSync(path)) {
      const png = readFileSync(path)
      if (sha256(png) === last.pngSha256 && pngSize(png).every((side) => side === size)) {
        sources.push([out, last])
        continue
      }
    }
    const png = draw(source.text, size)
    files.set(path, png)
    sources.push([out, { svg, sha256: source.sha256, pngSha256: sha256(png) }])
  }

  const list = Object.fromEntries(sources.sort(([a], [b]) => (a < b ? -1 : 1)))
  const json = `${JSON.stringify(list, null, 2)}\n`
  const listPath = join(packageDir, 'png-sources.json')
  if (readFileSync(listPath, 'utf8') !== json) files.set(listPath, json)

  writeAll(files)
  return [...files.keys()]
}

// Returns every way the committed pictures are out of date; an empty list means none is.
export function staleness(packageDir: string, root: string): string[] {
  const renders = readRenders(packageDir)
  const recorded = readSources(packageDir)
  const problems: string[] = []
  for (const out of Object.keys(recorded)) {
    if (!renders.some((r) => r.out === out)) {
      problems.push(`${out}: in png-sources.json but not renders.json`)
    }
  }
  for (const { svg, size, out } of renders) {
    const last = recorded[out]
    if (last?.svg !== svg) {
      problems.push(`${out}: png-sources.json does not list it as drawn from ${svg}`)
      continue
    }
    if (sha256(readFileSync(join(packageDir, 'svg', svg))) !== last.sha256) {
      problems.push(`${out}: ${svg} changed`)
    }
    const path = join(root, out)
    if (!existsSync(path)) {
      problems.push(`${out}: PNG is missing`)
      continue
    }
    const png = readFileSync(path)
    if (sha256(png) !== last.pngSha256) {
      problems.push(`${out}: PNG was edited`)
    } else if (!pngSize(png).every((side) => side === size)) {
      problems.push(`${out}: PNG is not ${size} x ${size}`)
    }
  }
  return problems
}

if (import.meta.main) {
  const packageDir = fileURLToPath(new URL('..', import.meta.url))
  for (const path of render(packageDir, join(packageDir, '../..'))) console.log(path)
}
