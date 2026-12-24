// biome-ignore lint/correctness/noNodejsModules: the test reads the package's drawings from disk
import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { svgViolations } from '../tools/svg-allowlist.ts'

const svgDir = new URL('../svg/', import.meta.url)
const drawings = [
  'app-icon.svg',
  'favicon-16.svg',
  'favicon.svg',
  'icon-composer-1-building.svg',
  'icon-composer-2-pupils.svg',
  'mark-on-dark.svg',
  'mark-one-colour.svg',
  'mark-small.svg',
  'mark.svg',
]

describe('svg/', () => {
  it('holds exactly the nine drawings', () => {
    expect(readdirSync(svgDir).sort()).toEqual(drawings)
  })

  it.each(drawings)('%s conforms to the allowlist', (name) => {
    expect(svgViolations(readFileSync(new URL(name, svgDir), 'utf8'))).toEqual([])
  })
})

const root = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">'
const wrap = (body: string) => `${root}${body}</svg>`
const ink = '#1f282d'
const path = `<path d="M0 0h10v10H0z" fill="${ink}"/>`
const minimal = wrap(`<title>w</title>${path}`)
const offPalette = '#123456'
const noBreakSpace = '\u00a0'
const cdata = (text: string) => `<![CDATA[${text}]]>`

describe('svgViolations', () => {
  it('accepts a minimal svg, self-closed or not, with whitespace between elements', () => {
    expect(svgViolations(minimal)).toEqual([])
    expect(svgViolations(wrap(`\r\n\t<g fill="#ff8a57">\n${path}\n</g>\n`))).toEqual([])
  })

  it.each([
    ['a script element', '<script>alert</script>', 'element script is not allowed'],
    ['a text element', '<text>w</text>', 'element text is not allowed'],
    ['an image element', '<image width="1"/>', 'element image is not allowed'],
    ['text outside title', 'words', 'text outside title'],
    ['an href', '<g href="x.svg"/>', 'attribute href on g is not allowed'],
    ['a style', '<g style="color:red"/>', 'attribute style on g is not allowed'],
    ['url() in a fill', '<g fill="url(#a)"/>', 'attribute fill on g holds a function or escape'],
    ['an escape', String.raw`<g transform="\75rl"/>`, 'attribute transform on g holds a function or escape'],
    ['a repeated attribute', '<g d="M0" d="M1"/>', 'g repeats attribute d'],
    ['a path without a fill', '<path d="M0 0"/>', 'path has no fill'],
    ['a rect without a fill', '<rect width="1" height="1"/>', 'rect has no fill'],
    ['a shape whose fill is only inherited', `<g fill="${ink}"><rect/></g>`, 'rect has no fill'],
    ['a fill outside the palette', `<rect fill="${offPalette}"/>`, 'fill on rect is not a palette colour'],
    ['a none fill on a group', '<g fill="none"/>', 'fill on g is not a palette colour'],
    ['a nested xmlns', '<g xmlns="x"/>', 'xmlns on nested g'],
    ['a mismatched closing tag', '<g></title>', 'unbalanced </title>'],
    ['a comment', '<!-- c -->', 'unparsed markup'],
    ['CDATA', cdata('c'), 'unparsed markup'],
    ['an entity', '&amp;', 'unparsed markup'],
    ['a single-quoted value', "<g fill='#1f282d'/>", 'unparsed markup'],
    ['a namespace prefix', '<g xlink:href="x"/>', 'unparsed markup'],
    ['non-XML whitespace', `<g${noBreakSpace}d="M0"/>`, 'unparsed markup'],
    ['an unterminated tag', '<g', 'unparsed markup'],
  ])('refuses %s', (_, body, problem) => {
    expect(svgViolations(wrap(body))).toContainEqual(expect.stringContaining(problem))
  })

  it.each([
    ['a doctype', `<!DOCTYPE svg>${minimal}`, 'unparsed markup at 0'],
    ['a processing instruction', `<?xml version="1.0"?>${minimal}`, 'unparsed markup at 0'],
    ['a character XML does not allow', minimal.replace('>w<', '>\u0001<'), 'character U+0001'],
    ['an unclosed element', root, 'unclosed svg'],
    ['a second root', minimal + minimal, '2 root elements'],
    ['an empty document', '', '0 root elements'],
    ['a root that is not svg', '<g></g>', 'root element is g'],
    ['a root without xmlns', '<svg></svg>', 'root svg declares xmlns undefined'],
    ['a root with another xmlns', '<svg xmlns="x"></svg>', 'root svg declares xmlns "x"'],
  ])('refuses %s', (_, source, problem) => {
    expect(svgViolations(source)).toContainEqual(expect.stringContaining(problem))
  })

  it('quotes unparsed markup from where the parse fails, cut to 40 characters', () => {
    const problems = svgViolations(wrap(`&${'x'.repeat(50)}`))
    expect(problems).toContain(`unparsed markup at ${root.length}: "&${'x'.repeat(39)}"`)
  })

  it('quotes a value it reports, so the value cannot add a line', () => {
    const problems = svgViolations(wrap('<path fill="a\nforged"/>'))
    expect(problems).toEqual([`fill on path is not a palette colour: ${JSON.stringify('a\nforged')}`])
  })
})
