import assert from 'node:assert/strict'
import { test } from 'node:test'

import { menuInput, menuSize, renderMenu } from '../src/menuView.ts'
import type { MenuItem } from '../src/menuView.ts'

const ITEMS: MenuItem[] = [
  { label: '● git-map', key: 'g', command: 'run-shell -b "ws toggle git-map"' },
  { label: '○ my notes', key: '', command: 'run-shell -b "ws toggle notes"' },
  { label: '', key: '', command: '' },
  { label: 'close', key: 'c', command: 'run-shell -b "ws close"' },
  { label: 'Alt+Shift+letter', key: '', command: '' },
]

// eslint-disable-next-line no-control-regex
const plain = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '')

test('the menu is as wide as its longest label and its key, one row an item', () => {
  assert.deepEqual(menuSize(ITEMS), { columns: 'Alt+Shift+letter'.length + 7, rows: 5 })
  const lines = renderMenu(ITEMS, 0, menuSize(ITEMS).columns)
  assert.deepEqual(lines.map(plain), [
    ' ● git-map         (g) ',
    ' ○ my notes            ',
    '─'.repeat(23),
    ' close             (c) ',
    ' Alt+Shift+letter      ',
  ])
  assert.ok(lines[0]?.startsWith('\x1b[7m'), 'the selected row is reversed')
  assert.ok(lines[4]?.startsWith('\x1b[2m'), 'a note is dimmed')
})

test('an item\'s key or Enter chooses; Esc, q and Ctrl+C close', () => {
  assert.deepEqual(menuInput(ITEMS, { selected: -1 }, 'c'), { selected: 3, chosen: 3 })
  assert.deepEqual(menuInput(ITEMS, { selected: 1 }, '\r'), { selected: 1, chosen: 1 })
  // Enter on nothing chosen yet does nothing.
  assert.deepEqual(menuInput(ITEMS, { selected: -1 }, '\r'), { selected: -1 })
  for (const key of ['\x1b', 'q', '\x03']) assert.equal(menuInput(ITEMS, { selected: 0 }, key).isClosed, true)
  // A key no item has does nothing.
  assert.deepEqual(menuInput(ITEMS, { selected: 0 }, 'z'), { selected: 0 })
})

test('the arrows move past separators and notes, round the ends', () => {
  assert.equal(menuInput(ITEMS, { selected: -1 }, '\x1b[B').selected, 0)
  assert.equal(menuInput(ITEMS, { selected: 1 }, '\x1b[B').selected, 3)
  assert.equal(menuInput(ITEMS, { selected: 3 }, '\x1b[B').selected, 0)
  assert.equal(menuInput(ITEMS, { selected: 0 }, '\x1b[A').selected, 3)
  assert.equal(menuInput(ITEMS, { selected: 0 }, '\x0e\x0e').selected, 3)
  assert.equal(menuInput(ITEMS, { selected: 3 }, '\x10').selected, 1)
})

test('the mouse selects the row it passes over and a click chooses it', () => {
  // Rows from 1: row 2 is the second item.
  assert.deepEqual(menuInput(ITEMS, { selected: 0 }, '\x1b[<35;4;2M'), { selected: 1 })
  assert.deepEqual(menuInput(ITEMS, { selected: 0 }, '\x1b[<0;4;4M\x1b[<0;4;4m'), { selected: 3, chosen: 3 })
  // Over a separator or a note: nothing to select or choose.
  assert.deepEqual(menuInput(ITEMS, { selected: 0 }, '\x1b[<35;4;3M\x1b[<0;4;5M\x1b[<0;4;5m'), { selected: 0 })
})
