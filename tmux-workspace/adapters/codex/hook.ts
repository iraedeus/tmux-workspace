// Codex runs this on the hooks `adapter install codex` adds: it reads the
// call on stdin and does it in the workspace. It never fails Codex: it prints
// nothing on stdout (SessionStart's would become the model's context), says
// what went wrong on stderr, and exits 0. Each call leaves a line in
// hook.log, beside the plan files: what came, how the pane was found, what
// was done, how long it took.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { run, runner } from '../../src/cli.ts'
import { parsePlan, PLAN_VERSION } from '../../src/planView.ts'
import type { PlanItem } from '../../src/planView.ts'
import type { Tmux } from '../../src/workspace.ts'
import { findPane, hookLog, readStdin, sessionDirOf, stateDirOf } from '../lib/hookIo.ts'
import { isCodexTui, whatToDo } from './codex.ts'
import type { HookCall } from './codex.ts'

const dirOf = (env: NodeJS.ProcessEnv) => stateDirOf(env, 'codex')

const isOpen = (items: readonly PlanItem[]) => items.some(i => i.status !== 'completed')

/** Does a hook call, and logs it: event, pane and how it was found, what was done, ms, any error. */
export function handle(call: HookCall, env: NodeJS.ProcessEnv = process.env, tmux?: Tmux): void {
  const start = Date.now()
  const action = whatToDo(call)
  let found = '-'
  let error = ''
  try {
    if (action.kind === 'nothing') return
    const cwd = typeof call.cwd === 'string' ? call.cwd : ''
    const isStart = call.hook_event_name === 'SessionStart'
    const { place, by } = findPane({ env, dir: dirOf(env), session: call.session_id ?? '', cwd, isStart, isTui: isCodexTui })
    found = `${place?.pane ?? 'none'} by ${by}`
    // Not in tmux: no workspace to tell.
    if (place === null) return
    // The tmux server Codex's pane is on: its TMUX tells the tmux command which.
    act(call, action, place.pane, env, tmux ?? runner({ ...env, TMUX: place.tmux }))
  } catch (err) {
    error = ` error: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`
    throw err
  } finally {
    const what = action.kind === 'event' ? `event ${action.name}` : action.kind
    const tool = call.tool_name === undefined ? '' : ` ${call.tool_name}`
    hookLog(dirOf(env), `${new Date(start).toISOString()} ${call.hook_event_name ?? '?'}${tool} pane ${found} -> ${what} ${Date.now() - start}ms${error}`)
  }
}

function act(call: HookCall, action: Exclude<ReturnType<typeof whatToDo>, { kind: 'nothing' }>, pane: string, env: NodeJS.ProcessEnv, t: Tmux): void {
  const ws = (words: string[]) => run([...words, '--main', pane], t)
  switch (action.kind) {
    case 'attach':
      ws(['attach', '--agent', 'codex'])
      return
    case 'detach':
      ws(['detach'])
      return
    case 'event':
      ws(['event', action.name])
      return
    case 'plan': {
      const file = join(sessionDirOf(dirOf(env), call.session_id ?? ''), 'plan.json')
      const before = existsSync(file) ? parsePlan(readFileSync(file, 'utf8')).items : []
      mkdirSync(join(file, '..'), { recursive: true })
      writeFileSync(file, JSON.stringify({ version: PLAN_VERSION, items: action.items }))
      // A new plan shows the block; an update only hands the file over, so a closed block stays closed.
      const isNew = !isOpen(before) && isOpen(action.items)
      ws(isNew ? ['event', 'plan.new', '--set', `plan=${file}`] : ['set', '--set', `plan=${file}`])
    }
  }
}

if (import.meta.main) {
  readStdin(input => {
    try {
      handle(JSON.parse(input) as HookCall)
    } catch (err) {
      process.stderr.write(`tmux-workspace (codex hook): ${err instanceof Error ? err.message.split('\n')[0] : String(err)}\n`)
    }
  })
}
