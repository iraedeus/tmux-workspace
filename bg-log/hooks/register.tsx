import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { BgLogWorkspaceSize, BgTask } from '../types'
import { openPopup, runTui, sessionDir, tmuxHost, workspaceCli } from './host'
import type { Host } from './host'
import { clock, displayLines, isOver, labelOf, mark, outputPathIn, stateOf } from './tail'
import { buildWindow, current, step, TAB_COUNT, terminalColor, WINDOW_ID } from './window'
import type { WindowInput } from './window'

const MOD = 'bg-log'
const PANE = 'bg-log'
const COMMAND = 'bg-log'
const TAIL_BYTES = 64 * 1024
const MAX_TASKS = 50

const tasks = atom({ plugin: 'bg-log', key: 'tasks' } as const, [] as BgTask[], { shape: 'tasks-1' })
const selected = atom({ plugin: 'bg-log', key: 'selected' } as const, null as string | null)
const tick = atom({ plugin: 'bg-log', key: 'tick' } as const, 0)

type $T = EngineInterface

// Module variables start over on a hot reload.
let ticker: { cancel: () => void } | null = null
let frame = 0
// The workspace window: its size, its clock while a command runs, and
// whether the workspace mod took the last publish.
let wsSize: BgLogWorkspaceSize = { columns: 60, rows: 8 }
let wsTicker: { cancel: () => void } | null = null
let hasWorkspace = false

async function isAutoOn($: $T): Promise<boolean> {
  return (await $.store.get('auto')) !== false
}

async function stateFile($: $T): Promise<string> {
  return `${await sessionDir($)}/tasks.json`
}

async function save($: $T): Promise<void> {
  await $.fs.write(await stateFile($), JSON.stringify({ tasks: await read($, tasks) }))
}

/** The last part of a file, or null when it cannot be read. */
async function readTail($: $T, path: string): Promise<string | null> {
  try {
    const { size } = await $.fs.stat(path)
    const offset = Math.max(0, size - TAIL_BYTES)
    return await $.fs.read(path, { offset, length: size - offset })
  } catch {
    return null
  }
}

/** Finds the output file Claude Code writes a background task to. */
async function findOutput($: $T, sessionId: string, taskId: string): Promise<string | null> {
  const script = [
    'for d in "${CLAUDE_CODE_TMPDIR:-}" "${TMPDIR:-}" /tmp; do',
    '  [ -n "$d" ] || continue',
    '  for f in "$d"/claude-*/*/"$1"/tasks/"$2".output; do',
    '    [ -f "$f" ] && { echo "$f"; exit 0; }',
    '  done',
    'done',
  ].join('\n')
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await $.process.run(['sh', '-c', script, 'sh', sessionId, taskId])
    const path = res.stdout.trim()
    if (path !== '') return path
    await $.clock.sleep(300)
  }
  return null
}

async function showFloating($: $T, host: Host): Promise<void> {
  await runTui($, host, 'pane.ts', [
    '--spawn',
    '--pane',
    host.pane,
    '--state',
    await stateFile($),
    '--cwd',
    await $.session.cwd(),
  ])
}

async function hideFloating($: $T, host: Host): Promise<void> {
  await runTui($, host, 'pane.ts', ['--kill', '--pane', host.pane])
}

async function isPaneUp($: $T): Promise<boolean> {
  return (await $.ui.panes()).some(p => p.id === PANE)
}

function startTicker($: $T): void {
  if (ticker !== null) return
  ticker = $.clock.every(1000, () => {
    frame++
    void update($, tick, n => (n ?? 0) + 1)
  })
}

function stopTicker(): void {
  ticker?.cancel()
  ticker = null
}

async function windowInput($: $T): Promise<WindowInput> {
  const list = await read($, tasks)
  const sel = await read($, selected)
  const wanted = new Set(list.slice(-TAB_COUNT).map(t => t.id))
  if (sel !== null) wanted.add(sel)
  const tails = new Map(
    await Promise.all(list.filter(t => wanted.has(t.id)).map(async t => [t.id, await readTail($, t.path)] as const)),
  )
  return { tasks: list, selected: sel, tails, now: Date.now(), frame, columns: wsSize.columns, rows: wsSize.rows }
}

function stopWsTicker(): void {
  wsTicker?.cancel()
  wsTicker = null
}

/**
 * Publishes the window to the workspace mod, if it is there, and keeps a
 * one-second clock on while a command runs, for the spinner and the output.
 */
async function publishWindow($: $T, depth = 0): Promise<void> {
  const input = await windowInput($)
  const win = buildWindow(input)
  let answer: { size: BgLogWorkspaceSize | null }
  try {
    if (win === null) {
      // No command yet: no window, the space goes to the others.
      await $.workspace.remove({ id: WINDOW_ID })
      hasWorkspace = true
      stopWsTicker()
      return
    }
    answer = await $.workspace.publish(win)
  } catch {
    // No workspace mod: the floating pane and /bg-log are the way.
    hasWorkspace = false
    stopWsTicker()
    return
  }
  hasWorkspace = true
  const size = answer.size
  if (size !== null && (size.columns !== wsSize.columns || size.rows !== wsSize.rows)) {
    wsSize = size
    if (depth === 0) return publishWindow($, 1)
  }
  const isRunning = input.tasks.slice(-TAB_COUNT).some(t => !isOver(stateOf(t, input.tails.get(t.id) ?? null)))
  if (!isRunning) stopWsTicker()
  else if (wsTicker === null) {
    wsTicker = $.clock.every(1000, () => {
      frame++
      void publishWindow($).catch(() => undefined)
    })
  }
}

/** A key pressed in the workspace window. */
async function onKey($: $T, key: string): Promise<void> {
  const input = await windowInput($)
  const task = current(input)
  if (key === 'n' || key === 'p') {
    const id = step(input.tasks, task?.id, key === 'n' ? 1 : -1)
    if (id !== null) await update($, selected, () => id)
    await publishWindow($)
    return
  }
  if (key === 'o' && task !== undefined) {
    const host = await tmuxHost($)
    if (host === null || host.client === '') {
      $.ui.toast(`The full log is in ${task.path}`)
      return
    }
    openPopup($, host, `${MOD}: ${labelOf(task, 40)}`, 'view.ts', ['--file', task.path], await $.session.cwd())
  }
}

function pick(list: readonly BgTask[], id: string | null): BgTask | undefined {
  return list.find(t => t.id === id) ?? list[list.length - 1]
}

async function onBackground($: $T, sessionId: string, command: string, description: string | undefined, response: unknown): Promise<void> {
  const r = (response ?? {}) as { backgroundTaskId?: unknown; backgroundOutputPath?: unknown; stdout?: unknown }
  if (typeof r.backgroundTaskId !== 'string' || r.backgroundTaskId === '') return
  const id = r.backgroundTaskId
  const given = typeof r.backgroundOutputPath === 'string' ? r.backgroundOutputPath : null
  const path = given ?? outputPathIn(String(r.stdout ?? '')) ?? (await findOutput($, sessionId, id))
  if (path === null) return
  const task: BgTask = {
    id,
    path,
    command,
    ...(description === undefined ? {} : { description }),
    startedAt: Date.now(),
  }
  await update($, tasks, list => [...(list ?? []).filter(t => t.id !== id), task].slice(-MAX_TASKS))
  await update($, selected, () => null)
  await save($)
  await publishWindow($)
  if (hasWorkspace) return
  const host = await tmuxHost($)
  if (host === null) return
  // A tmux workspace places the window itself: tell it a command started.
  const cli = await workspaceCli($)
  if (cli !== null) {
    await $.process.run(['sh', cli, 'event', 'task', '--main', host.pane, '--set', `state=${await stateFile($)}`], {
      timeoutMs: 15000,
    })
    return
  }
  if (await isAutoOn($)) await showFloating($, host)
}

async function onStop($: $T, taskId: string): Promise<void> {
  const list = await read($, tasks)
  if (!list.some(t => t.id === taskId)) return
  await update($, tasks, cur => (cur ?? []).map(t => (t.id === taskId ? { ...t, stoppedAt: Date.now() } : t)))
  await save($)
  await publishWindow($)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: COMMAND,
      description: 'Live output of background commands; `auto` toggles the floating pane, `close` hides it',
      argumentHint: '[auto|close]',
    })
    if (await isPaneUp($)) startTicker($)
    const result = await next(e)
    void publishWindow($).catch(() => undefined)
    return result
  })

  on('session.end', async ($, e, next) => {
    stopTicker()
    stopWsTicker()
    try {
      const host = await tmuxHost($)
      if (host !== null) await hideFloating($, host)
    } catch {
      // tmux is gone already.
    }
    return next(e)
  })

  // PostToolUse, not tool.call: a tool.call hook on Bash would turn off the
  // move of a running command to the background (Ctrl+B).
  on('classic.PostToolUse', { tool_name: 'Bash' }, async ($, e, next) => {
    const result = await next(e)
    try {
      const input = (e.tool_input ?? {}) as { command?: unknown; description?: unknown }
      await onBackground(
        $,
        e.session_id,
        String(input.command ?? ''),
        typeof input.description === 'string' ? input.description : undefined,
        e.tool_response,
      )
    } catch {
      // A task the mod missed is still in Claude Code's own list.
    }
    return result
  })

  on('classic.PostToolUse', { tool_name: /^(TaskStop|KillShell)$/ }, async ($, e, next) => {
    const result = await next(e)
    try {
      const r = (e.tool_response ?? {}) as { task_id?: unknown }
      const input = (e.tool_input ?? {}) as { task_id?: unknown; shell_id?: unknown }
      const id = r.task_id ?? input.task_id ?? input.shell_id
      if (typeof id === 'string') await onStop($, id)
    } catch {
      // Nothing to mark.
    }
    return result
  })

  // The workspace mod tells its windows their size and their keys by writing
  // its own values; the window answers without holding the write up.
  on('state.set', { plugin: 'workspace', key: 'sizes' }, async ($, e, next) => {
    const result = await next(e)
    const size = e.value?.[WINDOW_ID]
    if (size !== undefined && (size.columns !== wsSize.columns || size.rows !== wsSize.rows)) {
      wsSize = size
      void publishWindow($).catch(() => undefined)
    }
    return result
  }).catch(($, e, next) => next(e))

  on('state.set', { plugin: 'workspace', key: 'press' }, async ($, e, next) => {
    const result = await next(e)
    const press = e.value
    if (press !== null && press !== undefined && press.window === WINDOW_ID) void onKey($, press.key).catch(() => undefined)
    return result
  }).catch(($, e, next) => next(e))

  on('command.run', { command: COMMAND }, async ($, e) => {
    const word = e.args.trim()
    const host = await tmuxHost($)
    if (word === 'auto') {
      const isOn = !(await isAutoOn($))
      await $.store.set('auto', isOn)
      if (host !== null && !isOn) await hideFloating($, host)
      return {
        text: `Floating pane ${isOn ? 'on' : 'off'}${host === null ? ' (it shows when Claude Code runs inside tmux)' : ''}.`,
      }
    }
    if (word === 'close') {
      if (host !== null) await hideFloating($, host)
      if (await isPaneUp($)) await $.ui.close({ id: PANE })
      return {}
    }
    const list = await read($, tasks)
    if (host !== null && host.client !== '') {
      const task = pick(list, await read($, selected))
      if (task === undefined) return { text: 'No background commands in this session yet.' }
      // The whole log in less, following the end while the command runs.
      openPopup($, host, `${MOD}: ${labelOf(task, 40)}`, 'view.ts', ['--file', task.path], await $.session.cwd())
      return {}
    }
    if (await isPaneUp($)) {
      await $.ui.close({ id: PANE })
      return {}
    }
    const opened = await $.ui.open({ id: PANE, title: 'bg-log', closeOnEscape: true, rows: 16, backgroundColor: 'transparent' })
    if (opened.isPlaced) startTicker($)
    return {}
  })

  on('ui.close', async ($, e, next) => {
    const result = await next(e)
    if (e.id === PANE) stopTicker()
    return result
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    await read($, tick)
    const list = await read($, tasks)
    const task = pick(list, await read($, selected))
    if (task === undefined) {
      return <Text dimColor>No background commands in this session yet.</Text>
    }
    const shown = list.slice(-6)
    const states = await Promise.all(shown.map(async t => stateOf(t, await readTail($, t.path))))
    const text = await readTail($, task.path)
    const state = stateOf(task, text)
    const rows = Math.max(3, e.props.scroll.bodyRows - 3)
    const lines = text === null ? [] : displayLines(text, true).slice(-rows)
    const m = mark(state, frame)
    return (
      <Box flexDirection="column">
        <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
          {shown.map((t, i) => {
            const s = states[i]
            const tm = s === undefined ? { t: '?', c: 'inactive' } : mark(s, frame)
            return (
              <Button
                key={`task-${t.id}`}
                plain
                {...(t.id === task.id ? { autoFocus: true as const } : {})}
                onPress={() => update($, selected, () => t.id)}
              >
                {`${tm.t} ${labelOf(t, 24)}`}
              </Button>
            )
          })}
        </Box>
        <Text wrap="truncate-end">
          <Text color={terminalColor(m.c)}>{m.t}</Text>
          <Text dimColor>{` ${state.kind === 'running' ? `${clock(Date.now() - task.startedAt)}  ` : ''}${task.command.replace(/\s+/g, ' ')}`}</Text>
        </Text>
        {text === null ? <Text dimColor>The output file is gone: {task.path}</Text> : null}
        {lines.map(l => (
          <Text wrap="truncate-end">{l === '' ? ' ' : l}</Text>
        ))}
      </Box>
    )
  })
}
