import { expect, test } from 'claude-code/testing'

import { ansiSpans, buildWindow, current, step } from '../hooks/window'
import type { Line, WindowInput } from '../hooks/window'

const text = (line: Line) => line.map(s => s.t).join('')

const PYTEST = { id: 'b1', path: '/tmp/b1.output', command: 'pytest -q', description: 'Run tests', startedAt: 0 }
const DEMO = { id: 'b2', path: '/tmp/b2.output', command: 'sleep 30', startedAt: 5_000 }

const input = (extra: Partial<WindowInput> = {}): WindowInput => ({
  tasks: [PYTEST, DEMO],
  selected: null,
  tails: new Map([
    ['b1', '....\n\x1b[32m690 passed\x1b[0m in 6.35s\n[exited with code 0]\n'],
    ['b2', 'tick 1\ntick 2\n'],
  ]),
  now: 17_000,
  frame: 0,
  columns: 60,
  rows: 8,
  ...extra,
})

test('keeps the output in the terminal palette', async () => {
  expect(ansiSpans('\x1b[32m690 passed\x1b[0m in \x1b[1;31m1 failed\x1b[22m!\x1b[96m hint\x1b[90m dim')).toEqual([
    { t: '690 passed', c: 'green' },
    { t: ' in ' },
    { t: '1 failed', b: 1, c: 'red' },
    { t: '!', c: 'red' },
    { t: ' hint', c: 'cyanBright' },
    { t: ' dim', c: 'gray' },
  ])
  expect(ansiSpans('plain')).toEqual([{ t: 'plain' }])
  expect(ansiSpans('')).toEqual([])
})

test('shows a tab for each command and the end of the running one', async () => {
  const w = buildWindow(input())
  expect(text(w?.lines[0] ?? [])).toBe('✓ Run tests  ⠋ sleep 30')
  // The shown tab is inverse, the others dim.
  expect(w?.lines[0]?.find(s => s.t === ' sleep 30')?.i).toBe(1)
  expect(w?.lines[0]?.find(s => s.t === ' Run tests')?.d).toBe(1)
  expect(w?.lines[0]?.find(s => s.t === '✓')?.c).toBe('green')
  expect(w?.lines.slice(1).map(text)).toEqual(['tick 1', 'tick 2'])
  // The box's border tells what is shown and for how long it runs.
  expect(w?.badge).toEqual([{ t: '⠋', c: 'yellow' }, { t: ' sleep 30' }, { t: ' 0:12', d: 1 }])
  expect(w?.keys.map(k => k.key)).toEqual(['n', 'p', 'o'])
})

test('one command needs no tabs: the box is its output', async () => {
  const w = buildWindow(input({ tasks: [DEMO] }))
  expect(w?.lines.map(text)).toEqual(['tick 1', 'tick 2'])
})

test('a picked command that ended shows its colored output, no clock', async () => {
  const w = buildWindow(input({ selected: 'b1', rows: 2 }))
  // Two rows: the tabs and the last line of output.
  expect(w?.lines.slice(1)).toEqual([[{ t: '690 passed', c: 'green' }, { t: ' in 6.35s' }]])
  // The other command still runs: the badge says so.
  expect(text(w?.badge ?? [])).toBe('✓ Run tests +1')
})

test('the badge counts the other commands still running', async () => {
  const w = buildWindow(input({ tails: new Map([['b1', 'half'], ['b2', 'half']]) }))
  expect(text(w?.badge ?? [])).toBe('⠋ sleep 30 0:12 +1')
})

test('drops the tabs that do not fit', async () => {
  const w = buildWindow(input({ columns: 16 }))
  expect(text(w?.lines[0] ?? [])).toBe('✓ Run tests')
})

test('no command, no window; a lost file says so', async () => {
  expect(buildWindow(input({ tasks: [] }))).toBeNull()
  expect(text(buildWindow(input({ tails: new Map() }))?.lines[1] ?? [])).toBe('The output file is gone.')
})

test('n and p walk the tabs and wrap', async () => {
  expect(step([PYTEST, DEMO], 'b1', 1)).toBe('b2')
  expect(step([PYTEST, DEMO], 'b2', 1)).toBe('b1')
  expect(step([PYTEST, DEMO], 'b1', -1)).toBe('b2')
  expect(step([], undefined, 1)).toBeNull()
  expect(current(input({ selected: 'b1' }))?.id).toBe('b1')
  expect(current(input({ tails: new Map([['b1', 'half'], ['b2', 'x\n[exited with code 0]']]) }))?.id).toBe('b1')
})
