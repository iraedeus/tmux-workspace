import assert from 'node:assert/strict'
import { test } from 'node:test'

import { parseConfig } from '../src/config.ts'
import { menuItems, menuPopupArgs } from '../src/menu/items.ts'
import { menuInput, menuSize, renderMenu } from '../src/menu/view.ts'
import type { MenuItem } from '../src/menu/view.ts'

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

const CONFIG = parseConfig(
  '[[block]]\nname = "git-map"\ncmd = "x"\nkey = "g"\n[[block]]\nname = "notes"\ntitle = "my notes"\ncmd = "y"\n' +
    '[[layout]]\nname = "focus"\nblocks = []\n[[layout]]\nname = "code"\nblocks = ["git-map"]',
)

/** The menu's items as [label, key, command] rows; separators as ['', '', '']. */
function rows(items: readonly MenuItem[]): string[][] {
  return items.map(i => [i.label, i.key, i.command])
}

test('the menu marks the shown blocks, then offers the pane, the layouts and saving', () => {
  const view = {
    config: CONFIG,
    cli: '/opt/tmux workspace/cli',
    shown: new Set(['git-map']),
    pane: { id: '%3', isMain: false, isFloating: false, block: 'git-map' },
    saved: ['mine'],
    client: '/dev/pts/3',
    at: 'centre' as const,
  }
  const items = menuItems(view)
  const r = rows(items)
  assert.deepEqual(
    r.map(([label, key]) => `${key} ${label}`),
    [
      'g ● git-map',
      ' ○ my notes',
      ' ',
      'x float',
      'm move',
      '+ bigger',
      '- smaller',
      'c close',
      ' ',
      '1 focus',
      '2 code',
      '3 mine (saved)',
      ' ',
      's save layout for this project…',
      '? keys…',
      ' Alt+Shift+letter, Alt+1…9, Alt+`',
    ],
  )
  // Quiet: tmux shows what run-shell prints in the pane; the answer goes to the status line.
  assert.equal(r[0]?.[2], `run-shell -b "'/opt/tmux workspace/cli' --quiet toggle git-map"`)
  assert.equal(r[3]?.[2], `run-shell -b "'/opt/tmux workspace/cli' --quiet toggle-float --pane %3"`)
  assert.equal(r[11]?.[2], `run-shell -b "'/opt/tmux workspace/cli' --quiet restore mine"`)
  // Run after the menu has closed, outside any client: these name theirs.
  assert.match(r[13]?.[2] ?? '', /^command-prompt -t "\/dev\/pts\/3" -p "for this project, and in the menu as:" -I default .*save %1/)
  assert.match(r[14]?.[2] ?? '', /^display-popup -c "\/dev\/pts\/3" -E .*keys --wait/)
  assert.equal(r[5]?.[2], `run-shell -b "'/opt/tmux workspace/cli' --quiet resize + --pane %3"`)
  // The note at the end runs nothing.
  assert.equal(r[15]?.[2], '')
  // A popup, not display-menu: tmux 3.8 erases a menu over a pane that clears or scrolls.
  assert.deepEqual(menuPopupArgs(view, items, 'ui'), [
    'display-popup', '-c', '/dev/pts/3', '-t', '%3', '-b', 'rounded', '-T', ' workspace ',
    '-x', 'C', '-y', 'C', '-w', String(menuSize(items).columns + 2), '-h', '18', '-E', 'ui',
  ])
})

test('s saves for this project when it remembers its layout, only in the menu when not', () => {
  const view = { config: CONFIG, cli: 'ws', shown: new Set<string>(), saved: [], client: 'c', at: 'centre' as const, pane: { id: '%0', isMain: true, isFloating: false, block: '' } }
  const saving = (config: typeof CONFIG) => menuItems({ ...view, config }).find(i => i.key === 's')
  assert.equal(saving(CONFIG)?.label, 'save layout for this project…')
  const off = { ...CONFIG, look: { ...CONFIG.look, remember: false } }
  assert.equal(saving(off)?.label, 'save layout…')
  assert.match(saving(off)?.command ?? '', /^command-prompt -t "c" -p "save layout in the menu as:" -I default .*save %1/)
})

test('on the agent\'s pane the menu has nothing to float; a floating pane docks', () => {
  const view = { config: CONFIG, cli: 'ws', shown: new Set<string>(), saved: [], client: 'c', at: 'pane' as const }
  const main = rows(menuItems({ ...view, pane: { id: '%0', isMain: true, isFloating: false, block: '' } }))
  assert.equal(main.some(([label]) => ['float', 'move', 'bigger', 'smaller', 'close'].includes(label ?? '')), false)
  const floating = { ...view, pane: { id: '%4', isMain: false, isFloating: true, block: 'notes' } }
  const items = menuItems(floating)
  assert.ok(rows(items).some(([label, key]) => label === 'dock' && key === 'x'))
  // From a right click: at the pane's top left corner.
  assert.deepEqual(menuPopupArgs(floating, items, 'ui').slice(9, 13), ['-x', '#{popup_pane_left}', '-y', '#{popup_pane_top}'])
})
