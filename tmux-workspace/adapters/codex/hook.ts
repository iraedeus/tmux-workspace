// Codex runs this on the hooks `adapter install codex` adds: it reads the
// call on stdin and does it in the workspace. It never fails Codex: it prints
// nothing on stdout (SessionStart's would become the model's context), says
// what went wrong on stderr, and exits 0.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { run, runner } from '../../src/cli.ts'
import { parsePlan, PLAN_VERSION } from '../../src/planView.ts'
import type { PlanItem } from '../../src/planView.ts'
import type { Tmux } from '../../src/workspace.ts'
import { paneOf, whatToDo } from './codex.ts'
import type { HookCall } from './codex.ts'

function parentOf(pid: number): number | undefined {
  try {
    // /proc/<pid>/stat: pid (comm) state ppid …; comm may hold spaces and parentheses.
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
    const ppid = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1])
    return Number.isInteger(ppid) ? ppid : undefined
  } catch {
    return undefined
  }
}

/** The agent's pane: TMUX_PANE when Codex passed it on, else the pane this hook descends from. */
function agentPane(t: Tmux, env: NodeJS.ProcessEnv): string | null {
  if (env.TMUX && env.TMUX_PANE) return env.TMUX_PANE
  const panes = new Map<number, string>()
  for (const line of t(['list-panes', '-a', '-F', '#{pane_pid} #{pane_id}']).split('\n')) {
    const [pid, id] = line.split(' ')
    if (pid !== undefined && id !== undefined) panes.set(Number(pid), id)
  }
  return paneOf(process.ppid, panes, parentOf)
}

/** The session's plan file, in the workspace's state folder. */
function planFile(env: NodeJS.ProcessEnv, session: string): string {
  const state = env.XDG_STATE_HOME || join(homedir(), '.local', 'state')
  return join(state, 'tmux-workspace', 'codex', session.replace(/[^A-Za-z0-9_-]/g, '_') || 'session', 'plan.json')
}

const isOpen = (items: readonly PlanItem[]) => items.some(i => i.status !== 'completed')

export function handle(call: HookCall, env: NodeJS.ProcessEnv = process.env, t: Tmux = runner(env)): void {
  const action = whatToDo(call)
  if (action.kind === 'nothing') return
  const pane = agentPane(t, env)
  // Not in tmux: no workspace to tell.
  if (pane === null) return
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
      const file = planFile(env, call.session_id ?? '')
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
  let input = ''
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', (chunk: string) => (input += chunk))
  process.stdin.on('end', () => {
    try {
      handle(JSON.parse(input) as HookCall)
    } catch (err) {
      process.stderr.write(`tmux-workspace (codex hook): ${err instanceof Error ? err.message.split('\n')[0] : String(err)}\n`)
    }
  })
}
