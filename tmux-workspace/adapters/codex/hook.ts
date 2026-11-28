// Codex runs this on the hooks `adapter install codex` adds: it reads the
// call on stdin and does it in the workspace. It never fails Codex: it prints
// nothing on stdout (SessionStart's would become the model's context), says
// what went wrong on stderr, and exits 0. Each call leaves a line in
// hook.log, beside the plan files: what came, how the pane was found, what
// was done, how long it took.

import { existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { run, runner } from '../../src/cli.ts'
import { parsePlan, PLAN_VERSION } from '../../src/planView.ts'
import type { PlanItem } from '../../src/planView.ts'
import type { Tmux } from '../../src/workspace.ts'
import { pickCodex, tmuxOfAncestors, whatToDo } from './codex.ts'
import type { HookCall, Proc, TmuxPlace } from './codex.ts'

/** A process from /proc, or null when it is gone or not this user's. */
function readProc(pid: number): Proc | null {
  try {
    // stat: pid (comm) state ppid … starttime (the 22nd field); comm may hold spaces and parentheses.
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
    const env = new Map<string, string>()
    try {
      for (const kv of readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0')) {
        const at = kv.indexOf('=')
        if (at > 0 && kv.startsWith('TMUX')) env.set(kv.slice(0, at), kv.slice(at + 1))
      }
    } catch {
      // Not ours to read: no tmux to learn from it.
    }
    let cwd = ''
    try {
      cwd = readlinkSync(`/proc/${pid}/cwd`)
    } catch {
      // Not ours to read.
    }
    const args = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(a => a !== '')
    const tmux = env.get('TMUX')
    const pane = env.get('TMUX_PANE')
    return { pid, ppid: Number(fields[1]), start: Number(fields[19]), args, cwd, ...(tmux ? { tmux } : {}), ...(pane ? { pane } : {}) }
  } catch {
    return null
  }
}

function allProcs(): Map<number, Proc> {
  const out = new Map<number, Proc>()
  let names: string[] = []
  try {
    names = readdirSync('/proc')
  } catch {
    // No /proc (not Linux): only TMUX_PANE finds the pane.
  }
  for (const name of names) {
    if (!/^\d+$/.test(name)) continue
    const p = readProc(Number(name))
    if (p !== null) out.set(p.pid, p)
  }
  return out
}

/** Where a session's pane was found, kept so the next calls need not look again. */
function paneFile(env: NodeJS.ProcessEnv, session: string): string {
  return join(sessionDir(env, session), 'pane.json')
}

function samePath(a: string, b: string): boolean {
  try {
    return realpathSync(a) === realpathSync(b)
  } catch {
    return a === b
  }
}

/**
 * Codex's pane and how it was found: TMUX_PANE when the hook has it; the
 * pane found before in this session; an ancestor's (the TUI ran the hook);
 * the Codex TUI in the session's folder (its app server ran the hook).
 */
function agentPane(call: HookCall, env: NodeJS.ProcessEnv): { place: TmuxPlace | null; by: string } {
  if (env.TMUX && env.TMUX_PANE) return { place: { tmux: env.TMUX, pane: env.TMUX_PANE }, by: 'env' }
  const session = call.session_id ?? ''
  const kept = paneFile(env, session)
  if (session !== '' && existsSync(kept)) {
    try {
      const place = JSON.parse(readFileSync(kept, 'utf8')) as TmuxPlace
      if (typeof place.tmux === 'string' && typeof place.pane === 'string') return { place, by: 'session' }
    } catch {
      // Look again.
    }
  }
  const procs = allProcs()
  let place = tmuxOfAncestors(process.ppid, procs)
  let by = 'ancestors'
  if (place === null) {
    const cwd = typeof call.cwd === 'string' ? call.cwd : ''
    const inFolder = [...procs.values()].map(p => (samePath(p.cwd, cwd) ? { ...p, cwd } : p))
    place = pickCodex(inFolder, cwd, call.hook_event_name === 'SessionStart')
    by = 'codex-tui'
  }
  if (place !== null && session !== '') {
    mkdirSync(sessionDir(env, session), { recursive: true })
    writeFileSync(kept, JSON.stringify(place))
  }
  return { place, by }
}

/** The adapter's folder in the workspace's state folder. */
function stateDir(env: NodeJS.ProcessEnv): string {
  return join(env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'tmux-workspace', 'codex')
}

function sessionDir(env: NodeJS.ProcessEnv, session: string): string {
  return join(stateDir(env), session.replace(/[^A-Za-z0-9_-]/g, '_') || 'session')
}

/** The session's plan file. */
function planFile(env: NodeJS.ProcessEnv, session: string): string {
  return join(sessionDir(env, session), 'plan.json')
}

const LOG_LINES = 200

/** Appends a line to hook.log, keeping the last LOG_LINES. */
function log(env: NodeJS.ProcessEnv, line: string): void {
  try {
    const file = join(stateDir(env), 'hook.log')
    mkdirSync(stateDir(env), { recursive: true })
    const old = existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(l => l !== '') : []
    writeFileSync(file, `${[...old.slice(-(LOG_LINES - 1)), line].join('\n')}\n`)
  } catch {
    // The log is for looking into a problem; it never makes one.
  }
}

const isOpen = (items: readonly PlanItem[]) => items.some(i => i.status !== 'completed')

/** Does a hook call, and logs it: event, pane and how it was found, what was done, ms, any error. */
export function handle(call: HookCall, env: NodeJS.ProcessEnv = process.env, tmux?: Tmux): void {
  const start = Date.now()
  const action = whatToDo(call)
  let found = '-'
  let error = ''
  try {
    if (action.kind === 'nothing') return
    const { place, by } = agentPane(call, env)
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
    log(env, `${new Date(start).toISOString()} ${call.hook_event_name ?? '?'}${tool} pane ${found} -> ${what} ${Date.now() - start}ms${error}`)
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
