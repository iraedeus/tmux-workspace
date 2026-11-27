// The workspace menu as a popup: its picture and what a key or a click does.
// A popup, not tmux's display-menu: tmux 3.8 leaves a menu erased once the
// pane under it clears or scrolls, as Claude Code's does while it writes.
// Pure, in terminal colours.

/**
 * One row of the menu: an item that runs `command` (a tmux command), a note
 * (`command` ''), or a separator (`label` '').
 */
export type MenuItem = { label: string; key: string; command: string }

/** Where a key or a click leaves the menu: still open on a row, or done. */
export type MenuState = { selected: number; chosen?: number; isClosed?: boolean }

const SGR = { reset: '\x1b[0m', reverse: '\x1b[7m', dim: '\x1b[2m' }

const isItem = (i: MenuItem | undefined): boolean => i !== undefined && i.label !== '' && i.command !== ''

function width(s: string): number {
  return Array.from(s).length
}

/** The popup's inner size: the longest label, its key in brackets, a cell either side. */
export function menuSize(items: readonly MenuItem[]): { columns: number; rows: number } {
  const label = Math.max(0, ...items.map(i => width(i.label)))
  return { columns: label + 7, rows: items.length }
}

/** The menu's lines, the selected row reversed; notes dimmed; separators a rule. */
export function renderMenu(items: readonly MenuItem[], selected: number, columns: number): string[] {
  const label = columns - 7
  return items.map((i, n) => {
    if (i.label === '') return `${SGR.dim}${'─'.repeat(columns)}${SGR.reset}`
    const pad = ' '.repeat(Math.max(0, label - width(i.label)))
    const key = i.key === '' ? '   ' : `(${i.key})`
    if (i.command === '') return `${SGR.dim} ${i.label}${pad}  ${key} ${SGR.reset}`
    const row = ` ${i.label}${pad}  ${key} `
    return n === selected ? `${SGR.reverse}${row}${SGR.reset}` : row
  })
}

/** The next item from `from` going `step`, past notes and separators; `from` when none. */
function next(items: readonly MenuItem[], from: number, step: 1 | -1): number {
  for (let n = 1; n <= items.length; n++) {
    const at = (((from + step * n) % items.length) + items.length) % items.length
    if (isItem(items[at])) return at
  }
  return from
}

/**
 * What a piece of input does: an item's key or Enter chooses, the arrows (or
 * Ctrl+N, Ctrl+P) move, Esc, q and Ctrl+C close; the mouse selects what it
 * passes over and a click chooses. A click's rows are the popup's, from 1.
 */
export function menuInput(items: readonly MenuItem[], state: MenuState, data: string): MenuState {
  let { selected } = state
  let rest = data
  while (rest.length > 0) {
    const mouse = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])/.exec(rest)
    if (mouse !== null) {
      const button = Number(mouse[1])
      const row = Number(mouse[3]) - 1
      const onItem = isItem(items[row])
      // Motion, with or without a button held: the row under the pointer.
      if (button >= 32 && button < 64 && onItem) selected = row
      // Release of the left button: what it was pressed on.
      if (button === 0 && mouse[4] === 'm' && onItem) return { selected: row, chosen: row }
      rest = rest.slice(mouse[0].length)
      continue
    }
    const arrow = /^\x1b(?:\[|O)([AB])/.exec(rest)
    if (arrow !== null) {
      selected = next(items, selected, arrow[1] === 'A' ? -1 : 1)
      rest = rest.slice(arrow[0].length)
      continue
    }
    const c = rest[0] ?? ''
    rest = rest.slice(1)
    if (c === '\x1b' || c === '\x03') return { selected, isClosed: true }
    if (c === '\r' || c === '\n') {
      if (isItem(items[selected])) return { selected, chosen: selected }
      continue
    }
    if (c === '\x0e') selected = next(items, selected, 1)
    else if (c === '\x10') selected = next(items, selected, -1)
    else {
      const hit = items.findIndex(i => isItem(i) && i.key === c)
      if (hit >= 0) return { selected: hit, chosen: hit }
      if (c === 'q') return { selected, isClosed: true }
    }
  }
  return { selected }
}
