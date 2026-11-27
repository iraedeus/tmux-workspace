// The window bg-log publishes to the workspace mod: tabs for the newest
// commands, the shown one's time and command, the end of its output in
// color. Pure functions; register.tsx reads the files and publishes.

import type { BgTask } from '../types'
import { clock, displayLines, isOver, labelOf, mark, stateOf } from './tail'

export const WINDOW_ID = 'bg-log'
/** Commands that get a tab. */
export const TAB_COUNT = 5
/** Output rows the window asks for at most. */
const TAIL_ROWS = 12

export type Span = { t: string; c?: string; b?: 1; d?: 1; i?: 1 }
export type Line = Span[]

export type BgWindow = {
  id: string
  title: string
  lines: Line[]
  badge?: Line
  keys: { key: string; label: string }[]
  order: number
  weight: number
  maxRows: number
}

export type WindowInput = {
  tasks: readonly BgTask[]
  /** The task picked with n / p; null follows the newest running one. */
  selected: string | null
  /** The end of each task's output by id; null when the file is gone. */
  tails: ReadonlyMap<string, string | null>
  now: number
  /** The spinner's frame. */
  frame: number
  columns: number
  rows: number
}

export const KEYS = [
  { key: 'n', label: 'next' },
  { key: 'p', label: 'previous' },
  { key: 'o', label: 'full log' },
]

// The output keeps the terminal's own colors: Claude Code paints a terminal
// color name from the terminal's scheme, as the command's own codes would.
const NAMES = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white']
const ANSI: Record<number, string> = Object.fromEntries([
  ...NAMES.map((name, i) => [30 + i, name]),
  ...NAMES.map((name, i) => [90 + i, i === 0 ? 'gray' : `${name}Bright`]),
])

// The marks' color names (tail.ts, shared with the tmux pane) as the terminal's.
const MARK: Record<string, string> = { warning: 'yellow', success: 'green', error: 'red', inactive: 'gray' }

/** A mark's color name as the terminal's. */
export function terminalColor(c: string): string {
  return MARK[c] ?? c
}

function markOf(state: Parameters<typeof mark>[0], frame: number): { t: string; c: string } {
  const m = mark(state, frame)
  return { t: m.t, c: terminalColor(m.c) }
}

/** A line with SGR codes as styled spans; other codes are gone already. */
export function ansiSpans(line: string): Line {
  const out: Line = []
  let style: Omit<Span, 't'> = {}
  let last = 0
  const push = (t: string) => {
    if (t !== '') out.push({ t, ...style })
  }
  for (const m of line.matchAll(/\x1b\[([0-9;]*)m/g)) {
    push(line.slice(last, m.index))
    last = m.index + m[0].length
    const codes = (m[1] ?? '').split(';').map(c => (c === '' ? 0 : Number(c)))
    for (const code of codes) {
      if (code === 0) style = {}
      else if (code === 1) style = { ...style, b: 1 }
      else if (code === 2) style = { ...style, d: 1 }
      else if (code === 7) style = { ...style, i: 1 }
      else if (code === 22) {
        const { b: _b, d: _d, ...rest } = style
        style = rest
      } else if (code === 27) {
        const { i: _i, ...rest } = style
        style = rest
      } else if (code === 39) {
        const { c: _c, ...rest } = style
        style = rest
      } else if (ANSI[code] !== undefined) style = { ...style, c: ANSI[code] }
    }
  }
  push(line.slice(last))
  return out
}

function tailOf(input: WindowInput, task: BgTask): string | null {
  return input.tails.get(task.id) ?? null
}

/** The task the window shows: the picked one, else the newest running, else the newest. */
export function current(input: WindowInput): BgTask | undefined {
  const { tasks, selected } = input
  return (
    tasks.find(t => t.id === selected) ??
    [...tasks].reverse().find(t => !isOver(stateOf(t, tailOf(input, t)))) ??
    tasks[tasks.length - 1]
  )
}

/** The id `delta` tabs away from `id`, wrapping, among the tabbed tasks. */
export function step(tasks: readonly BgTask[], id: string | undefined, delta: number): string | null {
  const shown = tasks.slice(-TAB_COUNT)
  if (shown.length === 0) return null
  const at = Math.max(0, shown.findIndex(t => t.id === id))
  return shown[(at + delta + shown.length) % shown.length]?.id ?? null
}

/**
 * The window, or null with no command to show. Tabs only for several
 * commands; the border's badge names the shown one and how long it runs.
 */
export function buildWindow(input: WindowInput): BgWindow | null {
  const task = current(input)
  if (task === undefined) return null
  const shown = input.tasks.slice(-TAB_COUNT)
  const states = new Map(shown.map(t => [t.id, stateOf(t, tailOf(input, t))]))
  const stateOfTask = (t: BgTask) => states.get(t.id) ?? stateOf(t, tailOf(input, t))

  // Tabs, newest last, while they fit.
  const tabs: Line = []
  let used = 0
  for (const t of shown.length > 1 ? shown : []) {
    const m = markOf(stateOfTask(t), input.frame)
    const label = labelOf(t, 18)
    const width = (used === 0 ? 0 : 2) + m.t.length + 1 + label.length
    if (used > 0 && used + width > input.columns) break
    if (used > 0) tabs.push({ t: '  ' })
    tabs.push({ t: m.t, c: m.c }, t.id === task.id ? { t: ` ${label}`, i: 1 } : { t: ` ${label}`, d: 1 })
    used += width
  }

  const tail = tailOf(input, task)
  const room = Math.max(0, input.rows - (tabs.length > 0 ? 1 : 0))
  const output: Line[] =
    tail === null
      ? [[{ t: 'The output file is gone.', d: 1 }]]
      : displayLines(tail, false)
          .slice(-room)
          .map(ansiSpans)

  const state = stateOfTask(task)
  const m = markOf(state, input.frame)
  const badge: Line = [{ t: m.t, c: m.c }, { t: ` ${labelOf(task, 24)}` }]
  if (state.kind === 'running') badge.push({ t: ` ${clock(input.now - task.startedAt)}`, d: 1 })
  const others = shown.filter(t => t.id !== task.id && stateOfTask(t).kind === 'running').length
  if (others > 0) badge.push({ t: ` +${others}`, d: 1 })

  return {
    id: WINDOW_ID,
    title: 'bg-log',
    keys: KEYS,
    order: 20,
    weight: 1,
    lines: [...(tabs.length > 0 ? [tabs] : []), ...output],
    badge,
    maxRows: 1 + TAIL_ROWS,
  }
}
