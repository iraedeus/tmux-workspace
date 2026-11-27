// The floating pane: the last lines of Claude's background commands, at the
// top right of Claude Code's pane (under plan-pane's, when that is up). It
// never keeps the keyboard; a click on a tab picks a command, a click on the
// output opens its whole log in a popup. It closes a few seconds after the
// last command ends.
//
//   pane.ts --spawn --pane <claude pane> --state <tasks.json> --cwd <dir>   place it
//   pane.ts --kill  --pane <claude pane>                                     remove it
//   pane.ts --pane <claude pane> --state <tasks.json> --cwd <dir>           its own program
//   pane.ts --block [--origin event|key] --pane … --state … --cwd …         a tmux-workspace block
//
// As a block the workspace places the pane: it stays where it is put, takes
// keys (n / p pick a command, o opens its whole log, q closes), and closes by
// itself after the last command ends only when an event showed it.

import { closeSync, fstatSync, openSync, readFileSync, readSync, statSync } from 'node:fs'

import { clock, displayLines, fitAnsi, isOver, labelOf, mark, stateOf } from '../hooks/tail'
import type { TaskState } from '../hooks/tail'
import type { BgTask } from '../types'
import {
  arg,
  killFloating,
  nodeCommand,
  paint,
  panesOf,
  parseInput,
  placeFloating,
  popup,
  release,
  rowUnder,
  sgr,
  startScreen,
  tmux,
  windowSize,
} from './kit'
import type { Line } from './kit'

const MOD = 'bg-log'
/** Content rows at most. */
const HEIGHT = 10
/** Rows left free at the bottom for Claude Code's prompt and git-map's mini-map. */
const BOTTOM_FREE = 16
/** How long the pane stays after the last command ended. */
const KEEP_MS = 8000
const TAIL_BYTES = 64 * 1024

const pane = arg('pane') ?? process.env.TMUX_PANE ?? ''
// A block opened before the session's first background command starts with
// no state file; it picks up the one bg-log hands the workspace later.
let stateFile = arg('state') ?? ''
const cwd = arg('cwd') ?? process.cwd()
const isBlock = process.argv.includes('--block')
const isEventShown = arg('origin') === 'event'

type Geometry = { x: number; y: number; width: number; height: number }

function geometry(): Geometry | null {
  const size = windowSize(pane)
  if (size === null) return null
  const [w, h] = size
  const width = Math.min(80, Math.max(40, Math.floor(w * 0.45)))
  if (w < width + 30) return null
  const plan = panesOf('plan-pane', pane)[0]
  const y = plan === undefined ? 1 : rowUnder(plan)
  const height = Math.min(HEIGHT, h - y - BOTTOM_FREE)
  if (height < 4) return null
  return { x: w - width - 1, y, width, height }
}

function place(): void {
  const g = geometry()
  if (g === null) return
  placeFloating({
    mod: MOD,
    owner: pane,
    cwd,
    ...g,
    script: 'pane.ts',
    args: ['--pane', pane, '--state', stateFile, '--cwd', cwd],
  })
}

if (process.argv.includes('--kill')) {
  killFloating(MOD, pane)
  process.exit(0)
}

if (process.argv.includes('--spawn')) {
  if (pane !== '' && panesOf(MOD, pane).length === 0) place()
  process.exit(0)
}

// ---- the pane's own program -----------------------------------------------

function loadTasks(): BgTask[] {
  try {
    const parsed = JSON.parse(readFileSync(stateFile, 'utf8')) as { tasks?: BgTask[] }
    return Array.isArray(parsed.tasks) ? parsed.tasks : []
  } catch {
    return []
  }
}

function tailOf(path: string): { text: string; mtimeMs: number } | null {
  try {
    const fd = openSync(path, 'r')
    try {
      const { size, mtimeMs } = fstatSync(fd)
      const length = Math.min(size, TAIL_BYTES)
      const buf = Buffer.alloc(length)
      readSync(fd, buf, 0, length, size - length)
      return { text: buf.toString('utf8'), mtimeMs }
    } finally {
      closeSync(fd)
    }
  } catch {
    return null
  }
}

let tasks = loadTasks()
let stateMtime = 0
let chosen: string | null = null
let frame = 0
let allOverSince: number | null = null
/** Column ranges of the tabs on the first row, for clicks. */
let tabs: { id: string; from: number; to: number }[] = []
const placedAt = isBlock ? null : geometry()

function current(): BgTask | undefined {
  return tasks.find(t => t.id === chosen) ?? tasks.find(t => !isOver(stateOf(t, tailOf(t.path)?.text ?? null))) ?? tasks[tasks.length - 1]
}

function draw(): void {
  const columns = process.stdout.columns ?? 60
  const rows = process.stdout.rows ?? HEIGHT
  const task = current()
  if (task === undefined) {
    paint([sgr([{ t: ' No background commands yet.', d: 1 }])], rows)
    return
  }
  // Tabs: the newest commands that fit, the shown one inverse.
  const shown = tasks.slice(-5)
  const tabLine: Line = [{ t: ' ' }]
  let col = 1
  tabs = []
  for (const t of shown) {
    const st = stateOf(t, tailOf(t.path)?.text ?? null)
    const m = mark(st, frame)
    const label = labelOf(t, shown.length === 1 ? columns - 6 : 18)
    const width = m.t.length + 1 + label.length
    if (col + width > columns) break
    tabLine.push({ t: m.t, c: m.c }, { t: ` ${label}`, ...(t.id === task.id ? { i: 1 as const } : { d: 1 as const }) })
    tabs.push({ id: t.id, from: col + 1, to: col + width })
    tabLine.push({ t: '  ' })
    col += width + 2
  }
  const tail = tailOf(task.path)
  const state: TaskState = stateOf(task, tail?.text ?? null)
  const ended = state.kind === 'running' ? Date.now() : (tail?.mtimeMs ?? Date.now())
  const info: Line = [
    { t: ` ${clock(ended - task.startedAt)} `, d: 1 },
    { t: task.command.replace(/\s+/g, ' '), d: 1 },
  ]
  const room = Math.max(1, rows - 2)
  const body =
    tail === null
      ? [sgr([{ t: ' The output file is gone.', d: 1 }])]
      : displayLines(tail.text, false)
          .slice(-room)
          .map(l => ` ${fitAnsi(l, columns - 2)}`)
  paint([sgr(tabLine), fitAnsi(sgr(info), columns), ...body], rows)
}

/** A key in a workspace block: n / p pick a command, o opens its log, q closes. */
/**
 * Whether the pane closes a while after the last command ends: bg-log's own
 * floating pane always; a block only when an event showed it and it still
 * floats (docked, it stays).
 */
function closesWhenIdle(): boolean {
  if (!isBlock) return true
  if (!isEventShown) return false
  const own = process.env.TMUX_PANE ?? ''
  return own !== '' && (tmux(['display-message', '-p', '-t', own, '#{pane_floating_flag}']) ?? '').trim() === '1'
}

function onBlockKey(key: string): void {
  const shown = tasks.slice(-5)
  const at = shown.findIndex(t => t.id === current()?.id)
  if (key === 'n' || key === 'p') {
    const next = shown[(at + (key === 'n' ? 1 : -1) + shown.length) % shown.length]
    if (next !== undefined) chosen = next.id
    draw()
  } else if (key === 'o') {
    const task = current()
    if (task !== undefined) popup(pane, `bg-log: ${labelOf(task, 40)}`, nodeCommand('view.ts', ['--file', task.path]), cwd)
  } else if (key === 'q' || key === '\x03') process.exit(0)
}

function onInput(data: string): void {
  for (const piece of parseInput(data)) {
    if (typeof piece === 'string') {
      if (isBlock) {
        for (const key of piece) onBlockKey(key)
        continue
      }
      // A key that landed here by mistake: hand the keyboard back.
      release(pane)
      continue
    }
    if (!piece.isPress || piece.button !== 0) continue
    const tab = piece.row === 1 ? tabs.find(t => piece.col >= t.from && piece.col <= t.to) : undefined
    if (!isBlock) release(pane)
    if (tab !== undefined) {
      chosen = tab.id
      draw()
      continue
    }
    const task = current()
    if (task !== undefined) {
      popup(pane, `bg-log: ${labelOf(task, 40)}`, nodeCommand('view.ts', ['--file', task.path]), cwd)
    }
  }
}

startScreen(onInput, draw)

setInterval(() => {
  frame++
  draw()
}, 250)

setInterval(() => {
  // Claude Code's pane is gone: so is this one.
  const size = windowSize(pane)
  if (size === null) process.exit(0)
  // A tmux workspace was bound after this pane opened: it shows bg-log now.
  if (!isBlock && (tmux(['show-options', '-gqv', '@ws-cli']) ?? '').trim() !== '') process.exit(0)
  if (isBlock) {
    const handed = (tmux(['show-options', '-p', '-qv', '-t', pane, '@ws-var-state']) ?? '').trim()
    if (handed !== '' && handed !== stateFile) {
      stateFile = handed
      stateMtime = -1
    }
  }
  try {
    const m = statSync(stateFile).mtimeMs
    if (m !== stateMtime) {
      stateMtime = m
      tasks = loadTasks()
      chosen = null
      allOverSince = null
    }
  } catch {
    // No state yet.
  }
  // The window changed size, or plan-pane moved: go where the pane belongs
  // (place() ends this pane). A block stays where the workspace put it.
  if (!isBlock) {
    const g = geometry()
    if (g === null) process.exit(0)
    if (placedAt !== null && (g.x !== placedAt.x || g.y !== placedAt.y || g.width !== placedAt.width || g.height !== placedAt.height)) {
      place()
      return
    }
  }
  if (!closesWhenIdle()) {
    allOverSince = null
    return
  }
  const isAllOver = tasks.every(t => isOver(stateOf(t, tailOf(t.path)?.text ?? null)))
  if (!isAllOver) allOverSince = null
  else if (allOverSince === null) allOverSince = Date.now()
  else if (Date.now() - allOverSince > KEEP_MS) process.exit(0)
}, 1000)

draw()
