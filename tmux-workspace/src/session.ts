// An agent's own tmux session, from a terminal (`launch`, and `run` outside
// tmux): started out of sight and attached; once the agent ends, what it
// left on its screen is printed back to the terminal, as it would be without
// tmux (Claude Code's "claude --resume …"), and its exit code is kept. Once
// the terminal is closed, the agent's pane is detached (its layout
// remembered) and the session ends with it: nobody would see it again.

import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { constants, tmpdir } from 'node:os'
import { join } from 'node:path'

import { CLI, shellQuote } from './kit.ts'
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

/** The panes of session `s` attached to the workspace (`@ws-main`): its agents'. */
function agentPanes(s: Session, env: NodeJS.ProcessEnv): string[] {
  const listed = spawnSync('tmux', [...s.socket, 'list-panes', '-s', '-t', `=${s.name}`, '-F', '#{pane_id} #{@ws-main}'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env })
  return (listed.stdout ?? '').split('\n').filter(l => l.endsWith(' 1')).map(l => l.split(' ')[0] ?? '')
}

/**
 * Ends session `s`, which no terminal shows any more: its agents' panes are
 * detached first, as their own end would, so each project's layout is
 * remembered; then the session goes, and the agents with it. The detach is
 * the workspace's command, with TMUX naming the session's server. An agent's
 * own end hooks detach again once it is gone: a second detach does nothing.
 * The session is named exactly (`=`): tmux would take `codex-42` for
 * `codex-421` once `codex-42` is gone.
 */
function endUnseen(s: Session, env: NodeJS.ProcessEnv): void {
  const tmux = (args: string[]) => spawnSync('tmux', [...s.socket, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env })
  // The agent ended meanwhile, and its session with it.
  if (tmux(['has-session', '-t', `=${s.name}`]).status !== 0) return
  const server = tmux(['display-message', '-p', '#{socket_path}'])
  const inside: NodeJS.ProcessEnv = { ...env, TMUX: `${server.stdout.trim()},${process.pid},0` }
  delete inside.TMUX_WORKSPACE_SOCKET
  delete inside.TMUX_PANE
  for (const pane of agentPanes(s, env)) spawnSync(CLI, ['detach', '--main', pane], { stdio: 'ignore', env: inside })
  tmux(['kill-session', '-t', `=${s.name}`])
}

/**
 * Runs `s` in this terminal; answers the agent's exit code, or tmux's when it
 * has none. Closing the terminal sends this a SIGHUP, as it does tmux's
 * client: it is heard, not this process's end, and the session ends unseen.
 * A detach of tmux's own (prefix + d) leaves the session as it is.
 */
export async function runSession(s: Session, env: NodeJS.ProcessEnv): Promise<number> {
  const keep = mkdtempSync(join(tmpdir(), 'tmux-workspace-session-'))
  let isHungUp = false
  const hangUp = () => {
    isHungUp = true
  }
  process.on('SIGHUP', hangUp)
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
    // A SIGHUP that came while tmux had the terminal is heard now.
    await new Promise(resolve => setImmediate(resolve))
    if (isHungUp) {
      endUnseen(s, env)
      return 128 + constants.signals.SIGHUP
    }
    if (attached.status !== 0 && !existsSync(screen)) {
      process.stderr.write(attached.stderr)
      // No terminal to attach to (no TERM, say), or tmux lost it: the agent
      // would go on out of sight.
      endUnseen(s, env)
    }
    if (existsSync(screen)) {
      const text = leftText(readFileSync(screen, 'utf8'))
      if (text !== '') process.stdout.write(`${text}\x1b[0m\n`)
    }
    const code = existsSync(status) ? readFileSync(status, 'utf8').trim() : ''
    return /^\d+$/.test(code) ? Number(code) : (attached.status ?? 1)
  } finally {
    process.off('SIGHUP', hangUp)
    rmSync(keep, { recursive: true, force: true })
  }
}
