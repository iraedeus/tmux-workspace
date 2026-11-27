import { expect, test } from 'claude-code/testing'

import {
  allot,
  arrange,
  bandLine,
  body,
  bottomBorder,
  boxRow,
  cut,
  floatRows,
  floatWidth,
  moveDown,
  ordered,
  textOf,
  topBorder,
} from '../hooks/layout'
import type { WorkspaceWindow } from '../types'

const win = (id: string, extra: Partial<WorkspaceWindow> = {}): WorkspaceWindow => ({
  id,
  title: id,
  lines: [],
  ...extra,
})

test('stacks windows by order, then id', async () => {
  const list = ordered({ b: win('b'), a: win('a'), top: win('top', { order: 1 }) })
  expect(list.map(w => w.id)).toEqual(['top', 'a', 'b'])
})

test('gives every box its two borders and a row, the rest by weight', async () => {
  // 20 rows: 4 border rows, 16 body rows; 14 left after one each, split 2:1
  // (9.33 and 4.67), the spare row to the larger remainder.
  expect(allot([win('a', { weight: 2 }), win('b')], 20, null)).toEqual([10, 6])
  expect(allot([win('a'), win('b'), win('c')], 11, null)).toEqual([2, 2, 1])
})

test('hands what a capped window cannot use to the others', async () => {
  expect(allot([win('a', { maxRows: 3 }), win('b')], 20, null)).toEqual([3, 13])
  expect(allot([win('a', { maxRows: 3 }), win('b', { maxRows: 4 })], 20, null)).toEqual([3, 4])
})

test('a zoomed window takes the whole body, the others fold to their borders', async () => {
  expect(allot([win('a'), win('b'), win('c')], 20, 'b')).toEqual([0, 14, 0])
  // A zoom on a window that is gone is no zoom.
  expect(allot([win('a'), win('b')], 20, 'gone')).toEqual([8, 8])
})

test('a pane too short for every window fills bodies in order', async () => {
  expect(allot([win('a'), win('b'), win('c')], 7, null)).toEqual([1, 0, 0])
  expect(allot([win('a'), win('b')], 1, null)).toEqual([0, 0])
})

test('cuts a line with an ellipsis, by characters, keeping the styles', async () => {
  expect(cut([{ t: 'feat', c: 'green' }, { t: ': lazy table' }], 9)).toEqual([{ t: 'feat', c: 'green' }, { t: ': la…' }])
  expect(textOf(cut([{ t: 'short' }], 9))).toBe('short')
  expect(textOf(cut([{ t: '●○│╭' }], 3))).toBe('●○…')
})

test('cuts and pads the body to its rows', async () => {
  const w = win('a', { lines: [[{ t: 'one' }], [{ t: 'two' }], [{ t: 'three' }]] })
  expect(body(w, 2).map(textOf)).toEqual(['one', 'two'])
  expect(body(w, 4).map(textOf)).toEqual(['one', 'two', 'three', ''])
})

test('the top border carries the title and the badge, to the width exactly', async () => {
  const w = win('git-map', { badge: [{ t: 'main ↑2 *', c: 'green' }] })
  const top = topBorder(w, true, 36)
  expect(textOf(top)).toBe('╭─ git-map ─ main ↑2 * ────────────╮')
  expect(top.find(s => s.t === 'git-map')?.b).toBe(1)
  expect(top[0]?.c).toBe('green')
  expect(topBorder(w, false, 36)[0]?.c).toBe('gray')
  // Too narrow for the badge: it is cut, the corners stay.
  expect(textOf(topBorder(w, true, 21))).toBe('╭─ git-map ─ main… ─╮')
  expect(textOf(topBorder(win('bg-log'), false, 16))).toBe('╭─ bg-log ─────╮')
})

test('a body row sits between the sides, cut and padded', async () => {
  expect(textOf(boxRow([{ t: 'tick 18' }], 16, false))).toBe('│ tick 18      │')
  expect(textOf(boxRow([{ t: 'a long line of output' }], 16, false))).toBe('│ a long line… │')
  expect(boxRow([], 16, true)[0]).toEqual({ t: '│ ', c: 'green' })
})

test('the bottom border holds the keys that fit, the key list last', async () => {
  const keys = [
    { key: 'j', label: '↓' },
    { key: 'k', label: '↑' },
    { key: 'o', label: 'details' },
  ]
  // `╰─` + ` j: ↓` + ` k: ↑` + ` o: details` + ` h: keys` + ` ──…╯`
  const all = bottomBorder(keys, true, 40)
  expect(all.keys.map(k => k.key)).toEqual(['j', 'k', 'o', 'h'])
  expect(all.fill).toBe(40 - 2 - 5 - 5 - 11 - 8 - 2)
  // Narrower: the window's keys give way first, `h: keys` stays.
  expect(bottomBorder(keys, true, 24).keys.map(k => k.key)).toEqual(['j', 'k', 'h'])
  // An unfocused box has a plain border: `╰─` + `─` + fill + `╯`.
  expect(bottomBorder(keys, false, 40)).toEqual({ keys: [], fill: 36 })
})

test('the band joins the badges of the windows that have one', async () => {
  const list = [win('a', { badge: [{ t: 'main' }] }), win('b'), win('c', { badge: [{ t: '⠋ pytest' }] })]
  expect(textOf(bandLine(list) ?? [])).toBe('main │ ⠋ pytest')
  expect(bandLine([win('a')])).toBeNull()
})

test('the person’s order comes first, the rest by order and id', async () => {
  const list = [win('a', { order: 1 }), win('b', { order: 2 }), win('c', { order: 3 })]
  expect(arrange(list, ['c', 'a']).map(w => w.id)).toEqual(['c', 'a', 'b'])
  // An id that is gone is passed over.
  expect(arrange(list, ['gone', 'b']).map(w => w.id)).toEqual(['b', 'a', 'c'])
})

test('m moves a window one down, the last back to the top', async () => {
  expect(moveDown(['a', 'b', 'c'], 'a')).toEqual(['b', 'a', 'c'])
  expect(moveDown(['a', 'b', 'c'], 'c')).toEqual(['c', 'a', 'b'])
  expect(moveDown(['a'], 'a')).toEqual(['a'])
})

test('a folded window keeps its borders and gives its rows to the others', async () => {
  // 20 rows: 4 border rows, all 16 body rows to the window left in the pane.
  expect(allot([win('a'), win('b')], 20, null, new Set(['a']))).toEqual([0, 16])
})

test('floating windows stack within the room, each capped at twelve rows', async () => {
  const list = [win('git-map', { weight: 2 }), win('bg-log', { maxRows: 4 })]
  expect(floatRows(list, 40)).toEqual([12, 4])
  // Less room: 8 body rows shared as in the pane, 2:1 after one each.
  expect(floatRows(list, 12)).toEqual([5, 3])
  expect(floatWidth(160)).toBe(64)
  expect(floatWidth(40)).toBe(38)
})
