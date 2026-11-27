import { expect, test } from 'claude-code/testing'

import { clean, MAX_LINES, MAX_WINDOWS, sameSizes, withWindow, without } from '../hooks/protocol'
import type { WorkspaceWindow } from '../types'

const LOG: WorkspaceWindow = { id: 'bg-log', title: 'bg-log', lines: [[{ t: '⠋ pytest 0:12' }]] }

test('keeps the documented fields and drops the rest', async () => {
  const odd = {
    ...LOG,
    title: '',
    lines: [[{ t: 'ok', c: 'success', b: 1, x: 'junk' }, { nope: 1 }], 'not a line'],
    extra: true,
  } as unknown as WorkspaceWindow
  expect(clean(odd)).toEqual({ id: 'bg-log', title: 'bg-log', lines: [[{ t: 'ok', c: 'success', b: 1 }], []] })
  expect(clean({ ...LOG, id: '' })).toBeNull()
  expect(clean({ ...LOG, lines: Array.from({ length: 500 }, () => []) })?.lines.length).toBe(MAX_LINES)
})

test('a window keeps only keys the workspace leaves free', async () => {
  const keys = [
    { key: 'n', label: 'next task' },
    { key: '1', label: 'digit' },
    { key: 'w', label: 'next window' },
    { key: 'f', label: 'zoom' },
    { key: 'h', label: 'help' },
    { key: 'm', label: 'move' },
    { key: 'x', label: 'float' },
    { key: 'N', label: 'capital' },
  ]
  expect(clean({ ...LOG, keys })?.keys).toEqual([{ key: 'n', label: 'next task' }])
})

test('publishing adds or redraws a window, up to nine', async () => {
  const one = withWindow({}, LOG)
  expect(Object.keys(one ?? {})).toEqual(['bg-log'])
  const redrawn = withWindow(one ?? {}, { ...LOG, title: 'logs' })
  expect(redrawn?.['bg-log']?.title).toBe('logs')

  const full = Object.fromEntries(
    Array.from({ length: MAX_WINDOWS }, (_, i) => [`w${i}`, { id: `w${i}`, title: `w${i}`, lines: [] }]),
  )
  expect(withWindow(full, LOG)).toBeNull()
  expect(withWindow(full, { id: 'w0', title: 'again', lines: [] })?.w0?.title).toBe('again')
  expect(withWindow({}, { ...LOG, id: '' })).toBeNull()
})

test('removing a window that is not there changes nothing', async () => {
  expect(without({ 'bg-log': LOG }, 'bg-log')).toEqual({})
  expect(without({}, 'bg-log')).toBeNull()
})

test('compares the sizes window by window', async () => {
  const a = { 'git-map': { columns: 40, rows: 6 } }
  expect(sameSizes(a, { 'git-map': { columns: 40, rows: 6 } })).toBe(true)
  expect(sameSizes(a, { 'git-map': { columns: 40, rows: 7 } })).toBe(false)
  expect(sameSizes(a, {})).toBe(false)
})
