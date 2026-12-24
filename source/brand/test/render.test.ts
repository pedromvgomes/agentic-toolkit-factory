// biome-ignore lint/correctness/noNodejsModules: the test hashes the files it arranges
import { createHash } from 'node:crypto'
// biome-ignore-start lint/correctness/noNodejsModules: the test builds packages in temporary directories
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
// biome-ignore-end lint/correctness/noNodejsModules: the test builds packages in temporary directories
// biome-ignore lint/correctness/noNodejsModules: the test builds packages in temporary directories
import { tmpdir } from 'node:os'
// biome-ignore lint/correctness/noNodejsModules: the test builds packages in temporary directories
import { join } from 'node:path'
// biome-ignore lint/correctness/noNodejsModules: the test reads the package from disk
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { draw, pngSize, type Render, render, staleness } from '../tools/render.ts'

const packageDir = fileURLToPath(new URL('..', import.meta.url))
const svgDir = join(packageDir, 'svg')

describe('the package', () => {
  it('has no stale picture', () => {
    expect(staleness(packageDir, join(packageDir, '../..'))).toEqual([])
  })

  it.each(readdirSync(svgDir))('draws %s', (name) => {
    expect(pngSize(draw(readFileSync(join(svgDir, name), 'utf8'), 64))).toEqual([64, 64])
  })
})

const svg = (fill: string, viewBox = '0 0 10 10') =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}"><rect width="10" height="10" fill="${fill}"/></svg>`
const hash = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex')

describe('render', () => {
  let root: string
  let pkg: string
  const at = (path: string) => join(root, path)
  const inPkg = (path: string) => join(pkg, path)
  const list = () => JSON.parse(readFileSync(inPkg('png-sources.json'), 'utf8'))
  const setRenders = (...renders: Render[]) =>
    writeFileSync(inPkg('renders.json'), JSON.stringify(renders))
  const a: Render = { svg: 'a.svg', size: 16, out: 'out/deep/a.png' }
  const b: Render = { svg: 'b.svg', size: 8, out: 'b.png' }
  const run = () => render(pkg, root)
  const stale = () => staleness(pkg, root)
  // Every file under the temporary repository, to show that nothing was added.
  const tree = () => readdirSync(root, { recursive: true }).sort()

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'brand-'))
    pkg = join(root, 'pkg')
    mkdirSync(inPkg('svg'), { recursive: true })
    writeFileSync(inPkg('svg/a.svg'), svg('#1f282d'))
    writeFileSync(inPkg('svg/b.svg'), svg('#c0430f'))
    writeFileSync(inPkg('png-sources.json'), '{}\n')
    setRenders(a, b)
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('draws each entry and lists it, sorted by output path', () => {
    expect(run()).toEqual([at(a.out), at(b.out), inPkg('png-sources.json')])
    expect(pngSize(readFileSync(at(a.out)))).toEqual([16, 16])
    expect(pngSize(readFileSync(at(b.out)))).toEqual([8, 8])
    expect(Object.keys(list())).toEqual([b.out, a.out])
    expect(list()[a.out]).toEqual({
      svg: 'a.svg',
      sha256: hash(inPkg('svg/a.svg')),
      pngSha256: hash(at(a.out)),
    })
    expect(readFileSync(inPkg('png-sources.json'), 'utf8')).toMatch(/^\{\n {2}"b\.png".*\n\}\n$/s)
    expect(stale()).toEqual([])
  })

  it('lists the last of two entries sharing an output path, whose picture it writes', () => {
    setRenders(a, { ...b, out: a.out })
    run()
    expect(pngSize(readFileSync(at(a.out)))).toEqual([b.size, b.size])
    expect(list()[a.out]).toEqual({
      svg: b.svg,
      sha256: hash(inPkg('svg/b.svg')),
      pngSha256: hash(at(a.out)),
    })
  })

  it.each([
    ['departs from the allowlist', '<svg/>', 'departs from the SVG allowlist'],
    ['starts with a byte-order mark', `\ufeff${svg('#1f282d')}`, 'departs from the SVG allowlist'],
    ['is not UTF-8', Buffer.from([0x1f, 0x8b]), 'not valid'],
  ])('writes nothing when an SVG, listed or not, %s', (_, content, message) => {
    writeFileSync(inPkg('svg/unlisted.svg'), content)
    const before = tree()
    expect(run).toThrow(message)
    expect(tree()).toEqual(before)
  })

  it('writes nothing when a drawing fails', () => {
    writeFileSync(inPkg('svg/b.svg'), svg('#c0430f', '0 0 10 20'))
    const before = tree()
    expect(run).toThrow('drawn at 8 x 16, not 8 x 8')
    expect(tree()).toEqual(before)
  })

  it('refuses an entry whose SVG does not exist', () => {
    setRenders({ ...a, svg: 'none.svg' })
    expect(run).toThrow('svg/none.svg does not exist')
  })

  it('replaces nothing and leaves no temporary file when a file cannot be staged', () => {
    writeFileSync(at('blocker'), '')
    writeFileSync(at(b.out), 'old')
    setRenders(b, { ...a, out: 'blocker/a.png' })
    expect(run).toThrow()
    expect(tree().filter((path) => String(path).endsWith('.tmp'))).toEqual([])
    expect(readFileSync(at(b.out), 'utf8')).toBe('old')
    expect(list()).toEqual({})
  })

  it('leaves a matching picture alone, whoever drew it, and rewrites nothing', () => {
    // Only a header declaring 8 x 8: bytes this renderer would never produce.
    const png = Buffer.alloc(24)
    png.writeUInt32BE(8, 16)
    png.writeUInt32BE(8, 20)
    writeFileSync(at(b.out), png)
    writeFileSync(
      inPkg('png-sources.json'),
      `${JSON.stringify({ [b.out]: { svg: b.svg, sha256: hash(inPkg('svg/b.svg')), pngSha256: hash(at(b.out)) } }, null, 2)}\n`,
    )
    setRenders(b)
    const inode = statSync(inPkg('png-sources.json')).ino
    expect(run()).toEqual([])
    expect(readFileSync(at(b.out))).toEqual(png)
    expect(statSync(inPkg('png-sources.json')).ino).toBe(inode)
  })

  it('draws a deleted picture again, and only that one', () => {
    run()
    rmSync(at(a.out))
    expect(run()).toEqual([at(a.out)])
    expect(existsSync(at(a.out))).toBe(true)
  })

  it('drops a removed entry from the list and keeps its PNG', () => {
    run()
    setRenders(a)
    expect(stale()).toEqual([`${b.out}: in png-sources.json but not renders.json`])
    run()
    expect(Object.keys(list())).toEqual([a.out])
    expect(existsSync(at(b.out))).toBe(true)
    expect(stale()).toEqual([])
  })

  it.each([
    [
      'an entry the list lacks',
      () => setRenders(a, b, { ...b, out: 'c.png' }),
      'c.png: png-sources.json does not list it as drawn from b.svg',
    ],
    [
      'an entry naming another SVG',
      () => setRenders(a, { ...b, svg: 'a.svg' }),
      'b.png: png-sources.json does not list it as drawn from a.svg',
    ],
    [
      'a changed SVG',
      () => writeFileSync(inPkg('svg/b.svg'), svg('#ff8a57')),
      'b.png: b.svg changed',
    ],
    ['an edited PNG', () => writeFileSync(at(b.out), 'edited'), 'b.png: PNG was edited'],
    ['a missing PNG', () => rmSync(at(b.out)), 'b.png: PNG is missing'],
    ['a wrong size', () => setRenders(a, { ...b, size: 9 }), 'b.png: PNG is not 9 x 9'],
  ])('reports %s, which rendering repairs', (_, spoil, problem) => {
    run()
    spoil()
    expect(stale()).toEqual([problem])
    run()
    expect(stale()).toEqual([])
  })
})
