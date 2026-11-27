// What the TUI programs of a mod share: running tmux, placing a floating pane
// beside Claude Code's pane, drawing styled lines as ANSI, reading the mouse.
// The same file is copied into every mod of claude-mods, so each installs alone.

import { execFile, execFileSync } from 'node:child_process'

/** A run of text with one style: color name, bold, dim, inverse. */
export type Span = { t: string; c?: string; b?: 1; d?: 1; i?: 1 }
export type Line = Span[]

/** The tmux pane option that marks a floating pane as `<mod>:<Claude Code pane>`. */
export const TAG = '@claude-mods'

export function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i < 0 ? undefined : process.argv[i + 1]
}

/** Runs a tmux command; its trimmed output, or null when it failed. */
export function tmux(args: string[]): string | null {
  try {
    return execFileSync('tmux', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return null
  }
}

/** Shell-quotes one word for tmux, which runs a pane's command through sh. */
export function shellQuote(s: string): string {
  return `'${s.replaceAll("'", `'\\''`)}'`
}

/** The node command that runs one of the TUI scripts beside this file. */
export function nodeCommand(script: string, args: string[]): string {
  const dir = new URL('.', import.meta.url).pathname
  return [
    process.execPath,
    '--experimental-strip-types',
    '--no-warnings',
    '--import',
    `${dir}loader.mjs`,
    `${dir}${script}`,
    ...args,
  ]
    .map(shellQuote)
    .join(' ')
}

export type Box = { id: string; left: number; top: number; width: number; height: number }

/** The floating panes of `mod` that belong to the Claude Code pane `owner`. */
export function panesOf(mod: string, owner: string): Box[] {
  const format = `#{pane_id} #{pane_left} #{pane_top} #{pane_width} #{pane_height} #{${TAG}}`
  const list = tmux(['list-panes', '-t', owner, '-F', format]) ?? ''
  const boxes: Box[] = []
  for (const row of list.split('\n')) {
    const [id = '', left, top, width, height, tag] = row.split(' ')
    if (id === '' || tag !== `${mod}:${owner}`) continue
    boxes.push({ id, left: Number(left), top: Number(top), width: Number(width), height: Number(height) })
  }
  return boxes
}

export function windowSize(target: string): [number, number] | null {
  const size = tmux(['display-message', '-p', '-t', target, '#{window_width} #{window_height}'])
  if (size === null || size === '') return null
  const [w = 0, h = 0] = size.split(' ').map(Number)
  return [w, h]
}

/**
 * The content row (`-Y`) for a floating pane stacked under `box`: a floating
 * pane's border is drawn one cell outside its content, so its bottom border
 * sits at `top + height` and the next pane's top border one row below that.
 */
export function rowUnder(box: Box): number {
  return box.top + box.height + 2
}

/**
 * Opens a floating pane over `owner` running one of the mod's scripts, tags it,
 * gives the keyboard back to Claude Code and removes the mod's older panes there.
 */
export function placeFloating(opts: {
  mod: string
  owner: string
  cwd: string
  x: number
  y: number
  width: number
  height: number
  script: string
  args: string[]
}): string | null {
  const id = tmux([
    'new-pane',
    '-d',
    '-P',
    '-F',
    '#{pane_id}',
    '-t',
    opts.owner,
    '-x',
    String(opts.width),
    '-y',
    String(opts.height),
    '-X',
    String(opts.x),
    '-Y',
    String(opts.y),
    '-c',
    opts.cwd,
    '-S',
    'fg=blue',
    '-R',
    'fg=brightblack',
    nodeCommand(opts.script, opts.args),
  ])
  if (id === null || id === '') return null
  tmux(['set-option', '-p', '-t', id, TAG, `${opts.mod}:${opts.owner}`])
  release(opts.owner)
  for (const old of panesOf(opts.mod, opts.owner)) if (old.id !== id) tmux(['kill-pane', '-t', old.id])
  return id
}

export function killFloating(mod: string, owner: string): void {
  for (const box of panesOf(mod, owner)) tmux(['kill-pane', '-t', box.id])
}

/** Gives the keyboard back to Claude Code. */
export function release(owner: string): void {
  tmux(['select-pane', '-t', owner])
}

/** The first client attached to the session `pane` is in, or '' when none is. */
export function clientOf(pane: string): string {
  const session = tmux(['display-message', '-p', '-t', pane, '#{session_id}']) ?? ''
  if (session === '') return ''
  return tmux(['list-clients', '-F', '#{client_name}', '-t', session])?.split('\n')[0] ?? ''
}

/** Opens `command` in a tmux popup over `pane` and returns at once. */
export function popup(pane: string, title: string, command: string, cwd: string): void {
  const client = clientOf(pane)
  if (client === '') return
  // display-popup waits for the popup to close: start it in the background.
  execFile('tmux', [
    'display-popup',
    '-E',
    '-c',
    client,
    '-t',
    pane,
    '-d',
    cwd,
    '-w',
    '80%',
    '-h',
    '80%',
    '-b',
    'rounded',
    '-S',
    'fg=blue',
    '-T',
    ` ${title} `,
    command,
  ])
}

/** Types `text` into Claude Code's prompt, as if the person did. */
export function typeInto(pane: string, text: string): void {
  tmux(['send-keys', '-t', pane, '-l', text])
}

// Terminal colours (30–37, 90–97): the terminal's own theme paints them,
// as it paints everything else in it. A 256-colour code would be fixed.
const COLORS: Record<string, string> = {
  suggestion: '34',
  success: '32',
  warning: '33',
  merged: '35',
  claude: '91',
  error: '31',
  inactive: '90',
}

export function sgr(line: Line): string {
  let out = ''
  for (const s of line) {
    const codes = ['0']
    if (s.c !== undefined) codes.push(COLORS[s.c] ?? '39')
    if (s.b === 1) codes.push('1')
    if (s.d === 1) codes.push('2')
    if (s.i === 1) codes.push('7')
    out += `\x1b[${codes.join(';')}m${s.t}`
  }
  return `${out}\x1b[0m`
}

/** Paints whole lines at the top of the screen, clearing what is left over. */
export function paint(lines: string[], rows: number): void {
  const body = lines.slice(0, rows).map(l => `${l}\x1b[0m\x1b[K`)
  process.stdout.write(`\x1b[H${body.join('\r\n')}\x1b[J`)
}

export type Mouse = { button: number; col: number; row: number; isPress: boolean }

/** Splits terminal input into SGR mouse reports and plain keys. */
export function parseInput(data: string): (Mouse | string)[] {
  const out: (Mouse | string)[] = []
  let rest = data
  while (rest.length > 0) {
    const mouse = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])/.exec(rest)
    if (mouse !== null) {
      out.push({
        button: Number(mouse[1]),
        col: Number(mouse[2]),
        row: Number(mouse[3]),
        isPress: mouse[4] === 'M',
      })
      rest = rest.slice(mouse[0].length)
      continue
    }
    const key = /^\x1b\[[0-9;]*[A-Za-z~]|^\x1bO[A-Z]|^\x1b|^[\s\S]/.exec(rest)
    const k = key?.[0] ?? rest[0] ?? ''
    out.push(k)
    rest = rest.slice(Math.max(1, k.length))
  }
  return out
}

/** Turns on the mouse, hides the cursor and reads keys raw. */
export function startScreen(onInput: (data: string) => void, onResize: () => void): void {
  process.stdout.write('\x1b[?25l\x1b[?1000h\x1b[?1006h\x1b[H\x1b[2J')
  process.stdin.setRawMode?.(true)
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', onInput)
  process.stdout.on('resize', onResize)
}
