// An agent's own tmux session, from a terminal (`launch`, and `run` outside
// tmux): started out of sight and attached; once the agent ends, what it
// left on its screen is printed back to the terminal, as it would be without
// tmux (Claude Code's "claude --resume …"), and its exit code is kept.

import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { shellQuote } from './kit.ts'
import { tmuxQuote } from './tmux.ts'

export type Session = {
  /** tmux's server arguments: -L and -f. */
  socket: readonly string[]
  name: string
  cwd: string
  /** tmux's -e pairs for the session's environment. */
  env: readonly string[]
  command: readonly string[]
}

/**
 * Set in a session the workspace starts. A plugin with a view of its own
 * outside the workspace (git-map's mini-map) leaves it to the workspace's block.
 */
export const WORKSPACE_ENV = 'TMUX_WORKSPACE'

/** Where a session's leavings go: its pane's text, and its exit status. */
function leavings(keep: string): { screen: string; status: string } {
  return { screen: join(keep, 'screen'), status: join(keep, 'status') }
}

/**
 * The tmux command lines that run `s`: the session, started detached at the
 * terminal's size, with in the same command its pane kept once it dies and a
 * hook that writes its text and exit status into `keep` and ends the
 * session, so an agent that ends at once leaves them too; then the attach.
 * An argument of the agent's ending in `;` is escaped, not read as tmux's.
 * The agent has WORKSPACE_ENV from its first moment: its plugins know the
 * workspace will bind before `@ws-cli` is set.
 */
export function sessionCommands(s: Session, size: readonly [number, number], keep: string): string[][] {
  const { screen, status } = leavings(keep)
  const server = `tmux -S '#{socket_path}'`
  const save = [
    `${server} capture-pane -p -e -J -S - -t '#{pane_id}' > ${shellQuote(screen)}`,
    `echo '#{pane_dead_status}' > ${shellQuote(status)}`,
    `${server} kill-session -t '#{session_id}'`,
  ].join('; ')
  return [
    [
      ...s.socket,
      ...['new-session', '-d', '-s', s.name, '-x', String(size[0]), '-y', String(size[1]), '-c', s.cwd, '-e', `${WORKSPACE_ENV}=1`, ...s.env, '--', ...s.command.map(literal), ';'],
      ...['set-option', '-p', '-t', s.name, 'remain-on-exit', 'on', ';'],
      ...['set-option', '-p', '-t', s.name, 'remain-on-exit-format', '', ';'],
      ...['set-hook', '-t', s.name, 'pane-died', `run-shell ${tmuxQuote(save)}`],
    ],
    [...s.socket, 'attach-session', '-t', s.name],
  ]
}

/** An argument as tmux passes it on: one ending in `;` is tmux's own end of command, unless escaped. */
function literal(arg: string): string {
  return arg.endsWith(';') ? `${arg.slice(0, -1)}\\;` : arg
}

/** A pane's captured text without the blank lines tmux leaves below it. */
export function leftText(captured: string): string {
  const lines = captured.split('\n')
  while (lines.length > 0 && (lines.at(-1) ?? '').replace(/\x1b\[[0-9;:]*m/g, '').trim() === '') lines.pop()
  return lines.join('\n')
}

/** Runs `s` in this terminal; answers the agent's exit code, or tmux's when it has none. */
export function runSession(s: Session, env: NodeJS.ProcessEnv): number {
  const keep = mkdtempSync(join(tmpdir(), 'tmux-workspace-session-'))
  try {
    const size: [number, number] = [process.stdout.columns || 80, process.stdout.rows || 24]
    const [start = [], attach = []] = sessionCommands(s, size, keep)
    const started = spawnSync('tmux', start, { stdio: ['ignore', 'inherit', 'inherit'], env })
    if (started.error !== undefined) throw new Error(`tmux: ${started.error.message}`)
    if (started.status !== 0) return started.status ?? 1
    const { screen, status } = leavings(keep)
    // tmux's word on a failed attach is kept back: an agent that ended at
    // once took its session with it, and what it left is printed below.
    const attached = spawnSync('tmux', attach, { stdio: ['inherit', 'inherit', 'pipe'], env })
    if (attached.status !== 0 && !existsSync(screen)) {
      process.stderr.write(attached.stderr)
      // No terminal to attach to (no TERM, say): the agent would go on out of sight.
      spawnSync('tmux', [...s.socket, 'kill-session', '-t', s.name], { stdio: 'ignore', env })
    }
    if (existsSync(screen)) {
      const text = leftText(readFileSync(screen, 'utf8'))
      if (text !== '') process.stdout.write(`${text}\x1b[0m\n`)
    }
    const code = existsSync(status) ? readFileSync(status, 'utf8').trim() : ''
    return /^\d+$/.test(code) ? Number(code) : (attached.status ?? 1)
  } finally {
    rmSync(keep, { recursive: true, force: true })
  }
}
