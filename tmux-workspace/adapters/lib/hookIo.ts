// What a hook adapter does beyond the agent's own events: read the processes
// from /proc, find the agent's pane (and keep it per session), log each call,
// read the call from stdin. Shared by the Codex and Antigravity adapters.

import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { stateDir } from '../../src/kit.ts'
import { isStillThere, lineage, pickTui, placeOf } from './panes.ts'
import type { Proc, TmuxPlace } from './panes.ts'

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

/** Every process this user can read, by pid; none without /proc (not Linux). */
export function allProcs(): Map<number, Proc> {
  const out = new Map<number, Proc>()
  let names: string[] = []
  try {
    names = readdirSync('/proc')
  } catch {
    // No /proc: only TMUX_PANE finds the pane.
  }
  for (const name of names) {
    if (!/^\d+$/.test(name)) continue
    const p = readProc(Number(name))
    if (p !== null) out.set(p.pid, p)
  }
  return out
}

function samePath(a: string, b: string): boolean {
  try {
    return realpathSync(a) === realpathSync(b)
  } catch {
    return a === b
  }
}

/** The processes with their folders written as `cwd` where they are that folder. */
function inFolder(procs: ReadonlyMap<number, Proc>, cwd: string): Proc[] {
  return [...procs.values()].map(p => (p.cwd !== '' && samePath(p.cwd, cwd) ? { ...p, cwd } : p))
}

/** An adapter's folder in the workspace's state folder. */
export function stateDirOf(env: NodeJS.ProcessEnv, adapter: string): string {
  return join(stateDir(env), adapter)
}

/** A session's folder in an adapter's state folder. */
export function sessionDirOf(dir: string, session: string): string {
  return join(dir, session.replace(/[^A-Za-z0-9_-]/g, '_') || 'session')
}

export type PaneQuery = {
  env: NodeJS.ProcessEnv
  /** The adapter's state folder: the pane found for a session is kept there. */
  dir: string
  session: string
  /** The folder the agent works in, for finding its TUI. */
  cwd: string
  /** The call starts a session: with several TUIs in the folder, it is the newest one's. */
  isStart: boolean
  isTui: (p: Proc) => boolean
}

/** How long a session's folder is kept: one older is taken away when a session starts. */
const SESSION_DAYS = 7

/** Takes away the session folders in an adapter's folder older than `maxAgeMs`; its other files stay. */
export function pruneSessions(dir: string, maxAgeMs: number): void {
  let names: string[] = []
  try {
    names = readdirSync(dir)
  } catch {
    return
  }
  const before = Date.now() - maxAgeMs
  for (const name of names) {
    const path = join(dir, name)
    try {
      const st = statSync(path)
      if (st.isDirectory() && st.mtimeMs < before) rmSync(path, { recursive: true, force: true })
    } catch {
      // Gone already.
    }
  }
}

/** Takes a session's folder away: the session is over. */
export function endSession(dir: string, session: string): void {
  if (session !== '') rmSync(sessionDirOf(dir, session), { recursive: true, force: true })
}

/**
 * The agent's pane and how it was found: TMUX_PANE when the hook has it; the
 * pane found before in this session, while the agent's TUI is still in it;
 * an ancestor's (the agent's CLI ran the hook); the agent's TUI in the
 * session's folder (a daemon ran it). A start also takes away the sessions
 * a week old.
 */
export function findPane(q: PaneQuery): { place: TmuxPlace | null; by: string } {
  if (q.isStart) pruneSessions(q.dir, SESSION_DAYS * 86_400_000)
  if (q.env.TMUX && q.env.TMUX_PANE) return { place: { tmux: q.env.TMUX, pane: q.env.TMUX_PANE }, by: 'env' }
  const procs = allProcs()
  const kept = join(sessionDirOf(q.dir, q.session), 'pane.json')
  if (q.session !== '' && existsSync(kept)) {
    try {
      const place = JSON.parse(readFileSync(kept, 'utf8')) as TmuxPlace
      if (typeof place.tmux === 'string' && typeof place.pane === 'string' && isStillThere(place, procs.values(), q.isTui)) return { place, by: 'session' }
    } catch {
      // Look again.
    }
  }
  let place = ancestorsOf(q.env, procs).map(placeOf).find(p => p !== null) ?? null
  let by = 'ancestors'
  if (place === null) {
    place = placeOf(pickTui(inFolder(procs, q.cwd), q.cwd, q.isStart, q.isTui) ?? undefined)
    by = 'tui'
  }
  if (place !== null && q.session !== '') {
    mkdirSync(sessionDirOf(q.dir, q.session), { recursive: true })
    writeFileSync(kept, JSON.stringify(place))
  }
  return { place, by }
}

/**
 * The hook's ancestors, nearest first: the ones its wrapper handed over
 * (TMUX_WORKSPACE_HOOK_ANCESTORS, for a hook that runs in a session of its
 * own once the agent has its answer), else its own.
 */
function ancestorsOf(env: NodeJS.ProcessEnv, procs: ReadonlyMap<number, Proc>): Proc[] {
  const handed = env.TMUX_WORKSPACE_HOOK_ANCESTORS
  if (handed === undefined) return lineage(process.ppid, procs)
  return handed.split(' ').flatMap(pid => procs.get(Number(pid)) ?? [])
}

/** The agent's process: the nearest ancestor of the hook that is its TUI, else its TUI in the folder. */
export function agentPid(cwd: string, isTui: (p: Proc) => boolean, env: NodeJS.ProcessEnv = process.env): number | null {
  const procs = allProcs()
  const own = ancestorsOf(env, procs).find(isTui)
  return own?.pid ?? pickTui(inFolder(procs, cwd), cwd, true, isTui)?.pid ?? null
}

/** The lines hook.log keeps: the newest LOG_LINES once it has grown to twice that. */
/**
 * The fields of a hook call that decide what it does, for its line in
 * hook.log: ` source=startup`, ` reason=clear`; none when the call has none.
 */
export function callFields(call: Readonly<Record<string, unknown>>): string {
  return ['source', 'reason']
    .flatMap(k => (typeof call[k] === 'string' && call[k] !== '' ? [` ${k}=${String(call[k]).replace(/\s+/g, '_')}`] : []))
    .join('')
}

const LOG_LINES = 200

/**
 * Appends a line to the adapter's hook.log. One short append is never lost
 * to another hook's at the same moment; past 2 × LOG_LINES the file is cut to
 * the newest LOG_LINES, whole or not at all (a line written while it is cut
 * may go: rare, and it is only the log).
 */
export function hookLog(dir: string, line: string): void {
  try {
    const file = join(dir, 'hook.log')
    mkdirSync(dir, { recursive: true })
    appendFileSync(file, `${line}\n`)
    const lines = readFileSync(file, 'utf8').split('\n').filter(l => l !== '')
    if (lines.length <= 2 * LOG_LINES) return
    const tmp = `${file}.${process.pid}.tmp`
    writeFileSync(tmp, `${lines.slice(-LOG_LINES).join('\n')}\n`)
    renameSync(tmp, file)
  } catch {
    // The log is for looking into a problem; it never makes one.
  }
}

/** Reads all of stdin, then hands it to `use`. */
export function readStdin(use: (text: string) => void, waitMs = 3000): void {
  // The call is one JSON object. Codex may leave a background hook's stdin
  // open after it: the hook goes on once the object is whole, not at stdin's
  // end, or it would wait until Codex kills it at its timeout. With no whole
  // object within waitMs, it goes on with what came.
  let input = ''
  let isDone = false
  const finish = () => {
    if (isDone) return
    isDone = true
    clearTimeout(timer)
    process.stdin.pause()
    process.stdin.destroy()
    use(input)
  }
  const timer = setTimeout(finish, waitMs)
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', (chunk: string) => {
    input += chunk
    try {
      JSON.parse(input.replace(/^\uFEFF/, ''))
      finish()
    } catch {
      // Not whole yet.
    }
  })
  process.stdin.on('end', finish)
}
