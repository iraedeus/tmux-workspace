// Talking to tmux: the one way every tmux call goes (`Tmux`, so the tests can
// stand in for it), the workspace's own server, tmux's quoting, and the
// version the workspace needs.

import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

import { ROOT, WorkspaceError } from './kit.ts'

/** Runs one tmux command; answers its output, throws when tmux refuses. */
export type Tmux = (args: string[], input?: string) => string

/** The workspace's tmux server: its socket name, unless TMUX_WORKSPACE_SOCKET names another. */
export const SOCKET = 'tmux-workspace'

/** The server's tmux config: tmux out of sight (tmux.conf next to the command's folder). */
export const TMUX_CONF = join(ROOT, 'tmux.conf')

/** tmux's arguments for the workspace's server: its socket, and its config when it starts. */
export function serverArgs(env: NodeJS.ProcessEnv): string[] {
  return ['-L', env.TMUX_WORKSPACE_SOCKET || SOCKET, '-f', TMUX_CONF]
}

/** tmux on the server `env` names: TMUX_WORKSPACE_SOCKET's; else TMUX's; outside tmux, the workspace's own. */
export function runner(env: NodeJS.ProcessEnv = process.env): Tmux {
  // Outside tmux, the workspace's own server: the one launch starts agents on.
  const socket = env.TMUX_WORKSPACE_SOCKET ? ['-L', env.TMUX_WORKSPACE_SOCKET] : env.TMUX ? [] : ['-L', SOCKET]
  return (args, input) => {
    try {
      // env: its TMUX names the server when no socket is given.
      return execFileSync('tmux', [...socket, ...args], {
        env,
        encoding: 'utf8',
        stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
        ...(input === undefined ? {} : { input }),
      })
    } catch (err) {
      const stderr = (err as { stderr?: string }).stderr?.trim()
      throw new WorkspaceError(`tmux ${args[0]}: ${stderr || (err as Error).message}`)
    }
  }
}

/** A tmux double-quoted string: `$`, `~`, `"` and `\` escaped. */
export function tmuxQuote(s: string): string {
  return `"${s.replace(/[\\"$~]/g, c => `\\${c}`)}"`
}

/** tmux 3.8 brought what blocks need: titled floating panes, break-pane -W. */
export function isSupported(version: string): boolean {
  const m = /(\d+)\.(\d+)/.exec(version)
  if (m === null) return false
  const major = Number(m[1])
  const minor = Number(m[2])
  return major > 3 || (major === 3 && minor >= 8)
}
