// Detaching once an agent's process ends, for an agent whose CLI sends no
// end of session (Antigravity's): a waiter apart from the hook that started
// it, in a session of its own so the CLI ending the hook's process group
// does not end it, that looks at the process each second.
//
//   detachAfter.ts <pid> <agent pane>     (as the waiter)

import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import { run } from '../../src/cli.ts'
import { runner } from '../../src/tmux.ts'
import type { Tmux } from '../../src/tmux.ts'

/** On the agent's pane: the process waited for and its waiter, "<pid> <waiter pid>". */
const WAITER = '@ws-detach-after'

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    // EPERM: alive, someone else's.
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * Has `pane` detached once process `pid` ends. `env` is the one the waiter
 * runs tmux with: its TMUX (or TMUX_WORKSPACE_SOCKET) names the server. One
 * waiter per pane and process: a second call while it waits does nothing.
 */
export function detachAfter(pid: number, pane: string, env: NodeJS.ProcessEnv = process.env): void {
  if (!Number.isInteger(pid) || pid <= 1) return
  const t = runner(env)
  const [waited, waiter] = t(['show-options', '-p', '-qv', '-t', pane, WAITER]).trim().split(' ').map(Number)
  if (waited === pid && waiter !== undefined && isAlive(waiter)) return
  const child = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', fileURLToPath(import.meta.url), String(pid), pane], {
    detached: true,
    stdio: 'ignore',
    env,
  })
  child.unref()
  t(['set-option', '-p', '-t', pane, WAITER, `${pid} ${child.pid ?? 0}`])
}

/** Whether `pane` is attached: `@ws-main` on it (plugin API 1, read only). */
function isAttached(t: Tmux, pane: string): boolean {
  return t(['show-options', '-p', '-qv', '-t', pane, '@ws-main']).trim() === '1'
}

/** The waiter: each second, ends once the pane is detached (by anyone) or gone; detaches it once `pid` is gone. */
function wait(pid: number, pane: string, t: Tmux): void {
  const timer = setInterval(() => {
    try {
      if (!isAttached(t, pane)) return stop()
      if (isAlive(pid)) return
      run(['detach', '--main', pane], t)
      t(['set-option', '-p', '-u', '-t', pane, WAITER])
    } catch {
      // The pane or its server is gone: nothing left to detach.
    }
    stop()
  }, 1000)
  const stop = () => clearInterval(timer)
}

if (import.meta.main) {
  const [pid, pane] = process.argv.slice(2)
  if (pid !== undefined && pane !== undefined) wait(Number(pid), pane, runner())
}
