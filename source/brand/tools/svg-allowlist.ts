// The markup every SVG in the package is held to: an allowlist of elements and attributes, checked
// over a whole-document parse, rather than a list of known dangers a new spelling can slip past.
// Every fill is a colour of palette.json. A drawing that needs another element or attribute fails,
// and the allowlist is widened only after reviewing the new markup.
import palette from '../palette.json' with { type: 'json' }

const svgElements = new Set(['svg', 'title', 'g', 'path', 'rect'])
const svgAttributes = new Set([
  'xmlns',
  'viewBox',
  'width',
  'height',
  'role',
  'aria-label',
  'transform',
  'd',
  'fill',
  'fill-rule',
  'x',
  'y',
  'rx',
])
// A shape without a fill is painted black, a colour no palette entry vouches for.
const shapes = new Set(['path', 'rect'])
const colours = new Set<string>(
  Object.values(palette).flatMap((c) => ('dark' in c ? [c.light, c.dark] : [c.light])),
)
const svgNamespace = 'http://www.w3.org/2000/svg'

// Names are ASCII letters, digits and hyphens, so a namespace prefix, a non-ASCII name, a
// comment, CDATA, a doctype, a processing instruction, an entity or a single-quoted value is left
// unconsumed and fails the parse. Whitespace is XML's: space, tab, carriage return and line feed.
// A character such as U+00A0 that JavaScript's \s matches is not whitespace to an XML parser, so
// it is left unconsumed rather than read as a separator.
const svgToken =
  /<([A-Za-z][A-Za-z0-9-]*)((?:[ \t\r\n]+[A-Za-z][A-Za-z0-9-]*="[^"<>&]*")*)[ \t\r\n]*(\/?)>|<\/([A-Za-z][A-Za-z0-9-]*)>|([^<>&]+)/y
const svgAttribute = /[ \t\r\n]+([A-Za-z][A-Za-z0-9-]*)="([^"<>&]*)"/g
const xmlNonWhitespace = /[^ \t\r\n]/
// XML 1.0's Char production. Any other code point, a C0 control or a lone surrogate among them,
// makes the document ill-formed wherever it appears, including inside a title or a value.
const xmlNonChar = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u

// An attribute value as a diagnostic shows it: quoted, escaped and cut to 40 characters, so a
// value cannot write a line break or a forged entry into the list of problems.
const shown = (value: string | undefined) =>
  value === undefined ? 'undefined' : JSON.stringify(value.slice(0, 40))

// Returns every way the source departs from the allowlist; an empty list means it conforms.
export function svgViolations(source: string): string[] {
  const problems: string[] = []
  const nonChar = xmlNonChar.exec(source)
  if (nonChar) {
    const code = (nonChar[0].codePointAt(0) as number).toString(16).toUpperCase().padStart(4, '0')
    problems.push(`character U+${code} at ${nonChar.index} is not allowed in XML`)
    return problems
  }
  const open: string[] = []
  let roots = 0
  svgToken.lastIndex = 0
  while (svgToken.lastIndex < source.length) {
    const at = svgToken.lastIndex
    const m = svgToken.exec(source)
    if (!m) {
      problems.push(`unparsed markup at ${at}: ${JSON.stringify(source.slice(at, at + 40))}`)
      break
    }
    const [, name, attrs, selfClosing, closing, text] = m
    if (text !== undefined) {
      if (xmlNonWhitespace.test(text) && open.at(-1) !== 'title') {
        problems.push(`text outside title at ${at}`)
      }
    } else if (closing !== undefined) {
      if (open.pop() !== closing) problems.push(`unbalanced </${closing}> at ${at}`)
    } else {
      const element = name as string
      if (!svgElements.has(element)) problems.push(`element ${element} is not allowed`)
      const isRoot = open.length === 0
      if (isRoot) {
        roots += 1
        if (element !== 'svg') problems.push(`root element is ${element}`)
      }
      const seen = new Set<string>()
      let xmlns: string | undefined
      let fill: string | undefined
      for (const match of (attrs as string).matchAll(svgAttribute)) {
        const [, attr, value] = match as unknown as [string, string, string]
        const key = attr.toLowerCase()
        if (seen.has(key)) problems.push(`${element} repeats attribute ${attr}`)
        seen.add(key)
        if (!svgAttributes.has(attr)) {
          problems.push(`attribute ${attr} on ${element} is not allowed`)
        }
        // A presentation attribute is parsed as CSS, where a function such as url(), spelled
        // with or without escapes, can reach outside the document; only transform takes one.
        if (value.includes('\\') || (attr !== 'transform' && value.includes('('))) {
          problems.push(
            `attribute ${attr} on ${element} holds a function or escape: ${shown(value)}`,
          )
        }
        if (attr === 'xmlns') xmlns = value
        if (attr === 'fill') fill = value
      }
      if (fill === undefined) {
        if (shapes.has(element)) problems.push(`${element} has no fill`)
      } else if (!colours.has(fill)) {
        problems.push(`fill on ${element} is not a palette colour: ${shown(fill)}`)
      }
      if (isRoot && element === 'svg' && xmlns !== svgNamespace) {
        problems.push(`root svg declares xmlns ${shown(xmlns)}`)
      }
      if (!isRoot && xmlns !== undefined) problems.push(`xmlns on nested ${element}`)
      if (selfClosing !== '/') open.push(element)
    }
  }
  if (open.length > 0) problems.push(`unclosed ${open.join(', ')}`)
  if (roots !== 1) problems.push(`${roots} root elements`)
  return problems
}
