// How the workspace tiles its windows: their order, the rows each gets, the
// rounded box around each, and the summary row above the prompt. Pure.

import type { WorkspaceKey, WorkspaceLine, WorkspaceWindow } from '../types'

const DEFAULT_ORDER = 100
/** Border rows of a box: its top and its bottom. */
export const CHROME = 2
/** Columns a box's sides take: `│ ` and ` │`. */
export const SIDES = 4
/** The key that lists every key of the focused window. */
export const KEYS_KEY: WorkspaceKey = { key: 'h', label: 'keys' }

/** A floating window's body rows and box columns at most. */
export const FLOAT_ROWS = 12
export const FLOAT_COLUMNS = 64

const FOCUSED = 'green'
const UNFOCUSED = 'gray'

export function widthOf(s: string): number {
  return Array.from(s).length
}

export function textOf(line: WorkspaceLine): string {
  return line.map(s => s.t).join('')
}

function lineWidth(line: WorkspaceLine): number {
  return line.reduce((sum, s) => sum + widthOf(s.t), 0)
}

/** The windows top to bottom: by `order`, then `id`. */
export function ordered(windows: Readonly<Record<string, WorkspaceWindow>>): WorkspaceWindow[] {
  return Object.values(windows).sort(
    (a, b) => (a.order ?? DEFAULT_ORDER) - (b.order ?? DEFAULT_ORDER) || a.id.localeCompare(b.id),
  )
}

/** The windows in the person's order (`m`), then the rest as `ordered` has them. */
export function arrange(list: readonly WorkspaceWindow[], order: readonly string[]): WorkspaceWindow[] {
  const byId = new Map(list.map(w => [w.id, w]))
  const first = order.flatMap(id => {
    const w = byId.get(id)
    return w === undefined ? [] : [w]
  })
  return [...first, ...list.filter(w => !order.includes(w.id))]
}

/** The ids with `id` one place down; the last goes back to the top. */
export function moveDown(ids: readonly string[], id: string): string[] {
  const at = ids.indexOf(id)
  if (at < 0 || ids.length < 2) return [...ids]
  const rest = ids.filter(x => x !== id)
  return at === ids.length - 1 ? [id, ...rest] : [...rest.slice(0, at + 1), id, ...rest.slice(at + 1)]
}

/**
 * The body rows of each window when `rows` hold every box, borders
 * included. A folded window (one that floats) keeps its borders alone. A zoomed window takes every body row. Otherwise each window gets
 * one row, then the rest by `weight`, up to its `maxRows`; what a capped
 * window cannot use goes to the others. Too few rows fill bodies in order.
 */
export function allot(
  list: readonly WorkspaceWindow[],
  rows: number,
  zoom: string | null,
  folded: ReadonlySet<string> = new Set(),
): number[] {
  const n = list.length
  const total = Math.max(0, rows - CHROME * n)
  const out = list.map(() => 0)
  const zoomed = list.findIndex(w => w.id === zoom)
  if (zoomed >= 0) {
    out[zoomed] = total
    return out
  }
  const cap = list.map(w => (folded.has(w.id) ? 0 : Math.max(0, w.maxRows ?? Number.POSITIVE_INFINITY)))
  let left = total
  for (let i = 0; i < n && left > 0; i++) {
    const first = Math.min(1, cap[i] ?? 0)
    out[i] = first
    left -= first
  }
  let open = list.map((_, i) => i).filter(i => (out[i] ?? 0) < (cap[i] ?? 0))
  while (left > 0 && open.length > 0) {
    const weights = open.map(i => Math.max(0, list[i]?.weight ?? 1))
    const sum = weights.reduce((a, b) => a + b, 0) || open.length
    const share = open.map((_, k) => (left * (weights[k] ?? 1)) / sum)
    const full = open.filter((i, k) => (out[i] ?? 0) + (share[k] ?? 0) >= (cap[i] ?? 0))
    if (full.length > 0) {
      for (const i of full) {
        left -= (cap[i] ?? 0) - (out[i] ?? 0)
        out[i] = cap[i] ?? 0
      }
      open = open.filter(i => !full.includes(i))
      continue
    }
    // Nobody reaches a cap: whole rows by share, the remainder to the largest parts.
    const floors = share.map(Math.floor)
    let rest = left - floors.reduce((a, b) => a + b, 0)
    const byPart = open
      .map((i, k) => ({ i, k, part: (share[k] ?? 0) - (floors[k] ?? 0) }))
      .sort((a, b) => b.part - a.part || a.k - b.k)
    open.forEach((i, k) => {
      out[i] = (out[i] ?? 0) + (floors[k] ?? 0)
    })
    for (const { i } of byPart) {
      if (rest <= 0) break
      out[i] = (out[i] ?? 0) + 1
      rest--
    }
    left = 0
  }
  return out
}

/** The body rows of each floating window, stacked within `room` rows. */
export function floatRows(list: readonly WorkspaceWindow[], room: number): number[] {
  const capped = list.map(w => ({ ...w, maxRows: Math.min(w.maxRows ?? FLOAT_ROWS, FLOAT_ROWS) }))
  return allot(capped, room, null)
}

/** The columns of a floating box, within the room the float has. */
export function floatWidth(columns: number): number {
  return Math.max(0, Math.min(FLOAT_COLUMNS, columns - 2))
}

/** The line cut to `max` characters, `…` marking a cut; styles kept. */
export function cut(line: WorkspaceLine, max: number): WorkspaceLine {
  if (lineWidth(line) <= max) return line
  const out: WorkspaceLine = []
  let room = Math.max(0, max - 1)
  for (const s of line) {
    if (room <= 0) break
    const chars = Array.from(s.t)
    out.push({ ...s, t: chars.slice(0, room).join('') })
    room -= Math.min(room, chars.length)
  }
  const last = out[out.length - 1]
  if (last === undefined) return max > 0 ? [{ t: '…' }] : []
  out[out.length - 1] = { ...last, t: `${last.t}…` }
  return out
}

/** The window's body cut to `rows`, padded with empty lines. */
export function body(w: WorkspaceWindow, rows: number): WorkspaceLine[] {
  const lines = w.lines.slice(0, rows)
  while (lines.length < rows) lines.push([])
  return lines
}

/** `╭─ title ─ badge ───╮`, `width` characters; a narrow box cuts the badge. */
export function topBorder(w: WorkspaceWindow, isFocused: boolean, width: number): WorkspaceLine {
  const c = isFocused ? FOCUSED : UNFOCUSED
  const title = isFocused ? { t: w.title, b: 1 as const } : { t: w.title }
  const middle: WorkspaceLine = [title]
  if (w.badge !== undefined && w.badge.length > 0) middle.push({ t: ' ─ ', c }, ...w.badge)
  const shown = cut(middle, Math.max(1, width - 6))
  const fill = Math.max(1, width - 5 - lineWidth(shown))
  return [{ t: '╭─ ', c }, ...shown, { t: ` ${'─'.repeat(fill)}╮`, c }]
}

/** `│ line │`, the line cut and padded to the box. */
export function boxRow(line: WorkspaceLine, width: number, isFocused: boolean): WorkspaceLine {
  const c = isFocused ? FOCUSED : UNFOCUSED
  const inner = Math.max(0, width - SIDES)
  const shown = cut(line, inner)
  const pad = inner - lineWidth(shown)
  return [{ t: '│ ', c }, ...shown, ...(pad > 0 ? [{ t: ' '.repeat(pad) }] : []), { t: ' │', c }]
}

/** What a key takes in the bottom border: ` j: down`. */
function keyWidth(k: WorkspaceKey): number {
  return 1 + widthOf(k.key) + 2 + widthOf(k.label)
}

/**
 * The bottom border, `╰─ j: ↓ k: ↑ h: keys ──╯`: the focused box's keys that
 * fit, in order, the pinned ones always last; `fill` dashes before the corner.
 * An unfocused box's is plain: `╰─` + `─` + fill + `╯`.
 */
export function bottomBorder(
  keys: readonly WorkspaceKey[],
  isFocused: boolean,
  width: number,
  pinned: readonly WorkspaceKey[] = [KEYS_KEY],
): { keys: WorkspaceKey[]; fill: number } {
  if (!isFocused) return { keys: [], fill: Math.max(0, width - 4) }
  // `╰─`, the pinned keys, and at least ` ─╯`.
  let room = width - 2 - pinned.reduce((sum, k) => sum + keyWidth(k), 0) - 3
  const shown: WorkspaceKey[] = []
  for (const k of keys) {
    const need = keyWidth(k)
    if (need > room) break
    shown.push(k)
    room -= need
  }
  shown.push(...pinned)
  const used = shown.reduce((sum, k) => sum + keyWidth(k), 0)
  return { keys: shown, fill: Math.max(0, width - 4 - used) }
}

/** The badges of the windows that have one, for the row above the prompt. */
export function bandLine(list: readonly WorkspaceWindow[]): WorkspaceLine | null {
  const badges = list.map(w => w.badge ?? []).filter(b => b.length > 0)
  if (badges.length === 0) return null
  const line: WorkspaceLine = []
  badges.forEach((b, k) => {
    if (k > 0) line.push({ t: ' │ ', c: 'gray' })
    line.push(...b)
  })
  return line
}
