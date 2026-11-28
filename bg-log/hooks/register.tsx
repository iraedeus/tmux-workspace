import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { BgTask } from '../types'
import { joinWorkspace, openPopup, runTui, sessionDir, tmuxHost, workspaceCli } from './host'
import type { Host } from './host'
import { clock, displayLines, labelOf, mark, outputPathIn, stateOf, terminalColor } from './tail'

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

async function isAutoOn($: $T): Promise<boolean> {
  return (await $.store.get('auto')) !== false
}

async function stateFile($: $T): Promise<string> {
  return `${await sessionDir($)}/tasks.json`
}

async function save($: $T): Promise<void> {
  await $.fs.write(await stateFile($), JSON.stringify({ version: 1, tasks: await read($, tasks) }))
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
  const host = await tmuxHost($)
  if (host === null) return
  // A tmux workspace places the window itself: tell it a command started.
  const cli = await workspaceCli($)
  if (cli !== null) {
    await $.process.run(['sh', cli, 'event', 'task.start', '--main', host.pane, '--set', `state=${await stateFile($)}`], {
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
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: COMMAND,
      description: 'Live output of background commands; `auto` toggles the floating pane, `close` hides it',
      argumentHint: '[auto|close]',
    })
    if (await isPaneUp($)) startTicker($)
    void joinWorkspace($).catch(() => undefined)
    return next(e)
  })

  on('session.end', async ($, e, next) => {
    stopTicker()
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
