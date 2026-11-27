// The part of TOML a workspace config needs: comments, [tables],
// [[arrays of tables]], key = value with strings, integers, floats,
// booleans and arrays of them (over several lines too). Anything else is an
// error naming its line.

export type TomlValue = string | number | boolean | TomlValue[] | TomlTable
export type TomlTable = { [key: string]: TomlValue }

export class TomlError extends Error {
  readonly line: number

  constructor(message: string, line: number) {
    super(`line ${line}: ${message}`)
    this.line = line
  }
}

const BARE_KEY = /^[A-Za-z0-9_-]+$/

class Reader {
  pos = 0
  line = 1

  readonly text: string

  constructor(text: string) {
    this.text = text
  }

  get done(): boolean {
    return this.pos >= this.text.length
  }

  peek(): string {
    return this.text[this.pos] ?? ''
  }

  next(): string {
    const ch = this.text[this.pos++] ?? ''
    if (ch === '\n') this.line++
    return ch
  }

  fail(message: string): never {
    throw new TomlError(message, this.line)
  }

  /** Spaces and tabs; with `newlines`, also line ends and comments. */
  skip(newlines = false): void {
    while (!this.done) {
      const ch = this.peek()
      if (ch === ' ' || ch === '\t' || ch === '\r') this.next()
      else if (ch === '#' && newlines) this.skipComment()
      else if (ch === '\n' && newlines) this.next()
      else break
    }
  }

  skipComment(): void {
    while (!this.done && this.peek() !== '\n') this.next()
  }

  /** The rest of the line must be blank or a comment. */
  endLine(): void {
    this.skip()
    if (this.peek() === '#') this.skipComment()
    if (!this.done && this.peek() !== '\n') this.fail(`unexpected "${this.peek()}" after the value`)
  }
}

function parseKey(r: Reader, end: string): string[] {
  const parts: string[] = []
  for (;;) {
    r.skip()
    let key = ''
    if (r.peek() === '"' || r.peek() === "'") key = parseString(r)
    else {
      while (!r.done && /[A-Za-z0-9_-]/.test(r.peek())) key += r.next()
      if (!BARE_KEY.test(key)) r.fail(`expected a key, found "${r.peek()}"`)
    }
    parts.push(key)
    r.skip()
    if (r.peek() === '.') {
      r.next()
      continue
    }
    if (!end.includes(r.peek())) r.fail(`expected "${end[0]}" after the key "${parts.join('.')}"`)
    return parts
  }
}

function parseString(r: Reader): string {
  const quote = r.next()
  let out = ''
  for (;;) {
    if (r.done || r.peek() === '\n') r.fail('a string is not closed on its line')
    const ch = r.next()
    if (ch === quote) return out
    if (ch === '\\' && quote === '"') {
      const esc = r.next()
      const simple: Record<string, string> = { n: '\n', t: '\t', r: '\r', '"': '"', '\\': '\\', b: '\b', f: '\f' }
      if (simple[esc] !== undefined) out += simple[esc]
      else if (esc === 'u' || esc === 'U') {
        const len = esc === 'u' ? 4 : 8
        let hex = ''
        for (let i = 0; i < len; i++) hex += r.next()
        if (!/^[0-9A-Fa-f]+$/.test(hex)) r.fail(`bad escape \\${esc}${hex}`)
        out += String.fromCodePoint(parseInt(hex, 16))
      } else r.fail(`unknown escape \\${esc}`)
    } else out += ch
  }
}

function parseValue(r: Reader): TomlValue {
  r.skip()
  const ch = r.peek()
  if (ch === '"' || ch === "'") return parseString(r)
  if (ch === '[') return parseArray(r)
  let word = ''
  while (!r.done && /[A-Za-z0-9_+.\-]/.test(r.peek())) word += r.next()
  if (word === 'true') return true
  if (word === 'false') return false
  if (/^[+-]?\d[\d_]*$/.test(word)) return Number(word.replaceAll('_', ''))
  if (/^[+-]?\d[\d_]*\.\d[\d_]*$/.test(word)) return Number(word.replaceAll('_', ''))
  return r.fail(word === '' ? `expected a value, found "${ch}"` : `"${word}" is not a value (strings take quotes)`)
}

function parseArray(r: Reader): TomlValue[] {
  r.next()
  const out: TomlValue[] = []
  for (;;) {
    r.skip(true)
    if (r.peek() === ']') {
      r.next()
      return out
    }
    out.push(parseValue(r))
    r.skip(true)
    if (r.peek() === ',') r.next()
    else if (r.peek() !== ']') r.fail('expected "," or "]" in an array')
  }
}

function isTable(v: TomlValue | undefined): v is TomlTable {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** The table at `path` under `root`, made if missing; the last of an array of tables. */
function tableAt(r: Reader, root: TomlTable, path: string[]): TomlTable {
  let t = root
  for (const key of path) {
    const v = t[key]
    if (v === undefined) {
      const fresh: TomlTable = {}
      t[key] = fresh
      t = fresh
    } else if (isTable(v)) t = v
    else if (Array.isArray(v) && isTable(v[v.length - 1])) t = v[v.length - 1] as TomlTable
    else r.fail(`"${key}" is already a value`)
  }
  return t
}

export function parseToml(text: string): TomlTable {
  const r = new Reader(text)
  const root: TomlTable = {}
  let current = root
  for (;;) {
    r.skip(true)
    if (r.done) return root
    if (r.peek() === '[') {
      r.next()
      const isArray = r.peek() === '['
      if (isArray) r.next()
      const path = parseKey(r, ']')
      r.next()
      if (isArray) {
        if (r.peek() !== ']') r.fail('an array of tables ends with "]]"')
        r.next()
        const parent = tableAt(r, root, path.slice(0, -1))
        const name = path[path.length - 1] ?? ''
        const list = parent[name] ?? []
        if (!Array.isArray(list)) r.fail(`"${name}" is already a table`)
        const fresh: TomlTable = {}
        list.push(fresh)
        parent[name] = list
        current = fresh
      } else {
        current = tableAt(r, root, path)
      }
      r.endLine()
      continue
    }
    const path = parseKey(r, '=')
    r.next()
    const value = parseValue(r)
    const holder = tableAt(r, current, path.slice(0, -1))
    const key = path[path.length - 1] ?? ''
    if (holder[key] !== undefined) r.fail(`"${path.join('.')}" is set twice`)
    holder[key] = value
    r.endLine()
  }
}
