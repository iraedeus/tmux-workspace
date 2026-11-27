import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import type { WorkspaceWindow } from '../types'

const PANE = {
  plugin: 'workspace',
  component: 'Pane',
  requestId: 'workspace',
  props: {
    title: 'workspace',
    isFocused: true,
    bodyColumns: 40,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 12 },
    view: {},
  },
} as const

const BESIDE = {
  plugin: 'workspace',
  component: 'BesidePrompt',
  requestId: 'beside',
  props: { maxColumns: 20, floatRows: 30, floatColumns: 160, isWorking: false, view: {} },
} as const

const BAND = {
  plugin: 'workspace',
  component: 'AbovePrompt',
  requestId: 'band',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 4, bodyColumns: 80, scroll: { offset: 0, bodyRows: 4 }, view: {} },
} as const

type Hook = Parameters<TestBody>[1]
type World = { writes: Record<string, unknown>; opens: unknown[] }

/**
 * Stands for the engine and for mods that published `list` through
 * `$.workspace`; what the workspace writes lands in `writes` by key.
 */
function engine(on: Hook, list: WorkspaceWindow[] = [], stored: Record<string, unknown> = {}): World {
  const world: World = { writes: {}, opens: [] }
  const seeded: Record<string, unknown> = { windows: Object.fromEntries(list.map(w => [w.id, w])), ...stored }
  on('state.get', (_, e, next) =>
    e.plugin === 'workspace' && e.key in seeded && !(e.key in world.writes)
      ? { value: { value: seeded[e.key], version: 1 } }
      : next(e),
  )
  on('state.set', (_, e, next) => {
    if (e.plugin === 'workspace') world.writes[e.key] = e.value
    return next(e)
  })
  on('command.register', () => ({ value: { command: 'ws' } }))
  on('ui.panes', () => ({ value: [] }))
  on('ui.open', (_, e) => {
    world.opens.push(e)
    return { value: { isPlaced: true } }
  })
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  // A timer runs as its dispatch resolves.
  on('clock.after', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  return world
}

const GIT: WorkspaceWindow = {
  id: 'git-map',
  title: 'git-map',
  order: 10,
  weight: 2,
  badge: [{ t: 'main ↑2', c: 'success' }],
  lines: [[{ t: '● Add pair evaluation' }], [{ t: '○ Component table' }]],
  keys: [{ key: 'j', label: 'down' }],
}
const LOG: WorkspaceWindow = { id: 'bg-log', title: 'bg-log', order: 20, lines: [[{ t: '⠋ pytest 0:12' }]], badge: [{ t: '⠋ pytest' }] }

test('draws each window in a box, its title and badge in the top border', async ($, on) => {
  const world = engine(on, [GIT, LOG])
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Button', key: 'window-git-map' }))?.text).toMatch(/^╭─ git-map ─ main ↑2 ─+╮$/)
  expect(await ui.find({ type: 'Text', text: /Add pair evaluation/ })).toBeDefined()
  expect((await ui.find({ type: 'Button', key: 'window-bg-log' }))?.text).toMatch(/^╭─ bg-log ─ ⠋ pytest ─+╮$/)
  expect(await ui.find({ type: 'Text', text: /pytest 0:12/ })).toBeDefined()
  // The focused box shows its keys in the bottom border; no `1:` before a title.
  expect(await ui.find({ type: 'Button', key: 'key-j' })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'key-h' })).toBeDefined()

  // 12 rows: four border rows, 8 body rows; 6 after one each, split 2:1.
  // A window's body is the box less its sides.
  expect(world.writes.sizes).toEqual({
    'git-map': { columns: 36, rows: 5 },
    'bg-log': { columns: 36, rows: 3 },
  })
  await ui.unmount()
})

test('a key goes to the focused window; a click on a title moves the focus', async ($, on) => {
  const world = engine(on, [GIT, { ...LOG, keys: [{ key: 'n', label: 'next task' }] }])
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'key-j' })
  expect(world.writes.press).toEqual({ seq: 1, window: 'git-map', key: 'j' })

  await ui.press({ key: 'window-bg-log' })
  expect(await ui.find({ type: 'Button', key: 'key-j' })).toBeUndefined()
  await ui.press({ key: 'key-n' })
  expect(world.writes.press).toEqual({ seq: 2, window: 'bg-log', key: 'n' })
  await ui.unmount()
})

test('h lists every key in the focused box: w moves on, f zooms', async ($, on) => {
  const world = engine(on, [GIT, LOG])
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'key-h' })
  expect(await ui.find({ type: 'Button', key: 'help-j' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Add pair evaluation/ })).toBeUndefined()
  await ui.press({ key: 'help-w' })
  expect(world.writes.focus).toBe('bg-log')
  // A new focus closes the list.
  expect(await ui.find({ type: 'Button', key: 'help-w' })).toBeUndefined()

  await ui.press({ key: 'window-git-map' })
  await ui.press({ key: 'key-h' })
  await ui.press({ key: 'help-f' })
  expect(world.writes.zoom).toBe('git-map')
  expect(await ui.find({ type: 'Text', text: /pytest 0:12/ })).toBeUndefined()
  await ui.unmount()
})

test('an empty workspace says how windows get there', async ($, on) => {
  engine(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /No windows yet/ })).toBeDefined()
  await ui.unmount()
})

test('the row above the prompt joins the badges', async ($, on) => {
  engine(on, [GIT, LOG])
  const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await band.find({ type: 'Text', text: /│/ }))?.text).toBe('main ↑2 │ ⠋ pytest')
  await band.unmount()
})

test('/ws opens the pane on the terminal background, not a fill of its own', async ($, on) => {
  const world = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.command.run({
    command: 'ws',
    args: '',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: true, columns: 200 },
  })
  expect(world.opens).toEqual([expect.objectContaining({ id: 'workspace', backgroundColor: 'transparent', focus: true })])
})

test('x floats the focused window: the pane keeps its folded box, x brings it back', async ($, on) => {
  const world = engine(on, [GIT, LOG])
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })

  await ui.press({ key: 'key-x' })
  expect(world.writes.floating).toEqual(['git-map'])
  expect((await ui.find({ type: 'Button', key: 'window-git-map' }))?.text).toMatch(/^╭─ git-map ⇱ ─ main ↑2 ─+╮$/)
  expect(await ui.find({ type: 'Text', text: /Add pair evaluation/ })).toBeUndefined()
  // Its keys still reach it from the pane.
  await ui.press({ key: 'key-j' })
  expect(world.writes.press).toEqual({ seq: 1, window: 'git-map', key: 'j' })

  await ui.press({ key: 'key-x' })
  expect(world.writes.floating).toEqual([])
  expect(await ui.find({ type: 'Text', text: /Add pair evaluation/ })).toBeDefined()
  await ui.unmount()
})

test('m moves the focused window one down', async ($, on) => {
  const world = engine(on, [GIT, LOG])
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'key-h' })
  await ui.press({ key: 'help-m' })
  expect(world.writes.order).toEqual(['bg-log', 'git-map'])
  const tops = (await ui.findAll({ type: 'Button' })).map(b => b.key).filter(k => k?.startsWith('window-'))
  expect(tops).toEqual(['window-bg-log', 'window-git-map'])
  await ui.unmount()
})

test('a floating window is drawn over the transcript, above the prompt', async ($, on) => {
  const world = engine(on, [GIT, LOG], { floating: ['git-map'] })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const beside = await $.ui.mount({ ...BESIDE, surface: 'terminal' })
  expect(await beside.find({ type: 'Text', text: /^╭─ git-map ─ main ↑2 ─+╮$/ })).toBeDefined()
  expect(await beside.find({ type: 'Text', text: /Add pair evaluation/ })).toBeDefined()
  expect(await beside.find({ type: 'Text', text: /pytest 0:12/ })).toBeUndefined()
  // A 64-column box: the window is told the body inside it.
  expect(world.writes.sizes).toEqual({ 'git-map': { columns: 60, rows: 12 } })
  await beside.unmount()
})

test('nothing floats, nothing is drawn beside the prompt', async ($, on) => {
  engine(on, [GIT])
  const beside = await $.ui.mount({ ...BESIDE, surface: 'terminal' })
  expect(await beside.find({ type: 'Text' })).toBeUndefined()
  await beside.unmount()
})

test('while the pane is open the float stays in it: beside the prompt there is no room', async ($, on) => {
  engine(on, [GIT], { floating: ['git-map'], isOpen: true })
  const beside = await $.ui.mount({ ...BESIDE, surface: 'terminal' })
  expect(await beside.find({ type: 'Text' })).toBeUndefined()
  await beside.unmount()
})

test('/ws says whether the pane is open, for the floats', async ($, on) => {
  const world = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ws = { command: 'ws', args: '', origin: { kind: 'composer' as const }, presentation: { isFullscreen: true, columns: 200 } }
  await $.command.run(ws)
  expect(world.writes.isOpen).toBe(true)
})
