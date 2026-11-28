// `launch`: an agent started from a terminal goes into a session of its own
// on the workspace's tmux server, kept out of sight, so it looks as it does
// without tmux and the workspace can place blocks around it; every agent
// launched so shares the one server. Inside tmux, outside a terminal, or for
// a subcommand that is no session (codex exec, claude -p), it runs as it is.

import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

import { ROOT } from './config.ts'

/** The workspace's tmux server: its socket name, unless TMUX_WORKSPACE_SOCKET names another. */
export const SOCKET = 'tmux-workspace'

/** The server's tmux config: tmux out of sight (tmux.conf next to the command's folder). */
export const TMUX_CONF = join(ROOT, 'tmux.conf')

/** tmux's arguments for the workspace's server: its socket, and its config when it starts. */
export function serverArgs(env: NodeJS.ProcessEnv): string[] {
  return ['-L', env.TMUX_WORKSPACE_SOCKET || SOCKET, '-f', TMUX_CONF]
}

/** The agents with an adapter of their own, and which of their command lines are no session. */
const AGENTS: Readonly<Record<string, (args: readonly string[]) => boolean>> = {
  claude: args => args.includes('-p') || args.includes('--print') || ['mcp', 'config', 'doctor', 'update', 'install', 'plugin', 'migrate-installer', 'setup-token', '--version', '-v', '--help', '-h'].includes(args[0] ?? ''),
  codex: args =>
    [
      'agents', 'exec', 'e', 'review', 'login', 'logout', 'mcp', 'mcp-server', 'plugin', 'app-server', 'remote-control', 'completion', 'update', 'doctor',
      'sandbox', 'debug', 'apply', 'a', 'archive', 'delete', 'unarchive', 'migrate-rollouts', 'migrate-nfs-db', 'cloud', 'exec-server', 'features', 'help',
      '--help', '-h', '--version', '-V',
    ].includes(args[0] ?? ''),
  agy: args => args.includes('-p') || args.includes('--print') || ['acp', 'mcp', 'plugin', 'plugins', 'remote-control', 'mic-serve', 'help', '--help', '-h', '--version'].includes(args[0] ?? ''),
}

/** The agents launch knows: the ones whose adapters follow them. */
export const KNOWN_AGENTS = Object.keys(AGENTS)

export type LaunchContext = { inTmux: boolean; isTty: boolean; cwd: string; pid: number; cli: string }

export type LaunchPlan = { kind: 'plain' | 'tmux' | 'run'; argv: string[] }

/**
 * What launching `agent` with `args` does: runs it as it is, starts it in a
 * new session on the workspace's server, or, for an agent with no adapter,
 * hands it to `run` (which starts the session and follows the agent itself).
 */
export function launchPlan(agent: string, args: readonly string[], c: LaunchContext, env: NodeJS.ProcessEnv): LaunchPlan {
  const isPlain = AGENTS[agent]
  if (c.inTmux || !c.isTty || isPlain?.(args) === true) return { kind: 'plain', argv: [agent, ...args] }
  if (isPlain === undefined) return { kind: 'run', argv: [c.cli, 'run', '--agent', agent, '--', agent, ...args] }
  return {
    kind: 'tmux',
    argv: ['tmux', ...serverArgs(env), 'new-session', '-s', `${agent}-${c.pid}`, '-c', c.cwd, '-e', 'CLAUDE_CODE_TMUX_TRUECOLOR=1', '--', agent, ...args],
  }
}

/** Runs `tmux-workspace launch <agent> [args…]` from this process; answers the exit code. */
export function runLaunch(argv: readonly string[], cli: string, env: NodeJS.ProcessEnv = process.env): number {
  const [agent, ...args] = argv
  if (agent === undefined || agent === '') throw new Error(`launch needs an agent: tmux-workspace launch ${KNOWN_AGENTS.join('|')}|<command> [args…]`)
  const plan = launchPlan(agent, args, { inTmux: Boolean(env.TMUX), isTty: process.stdin.isTTY === true && process.stdout.isTTY === true, cwd: process.cwd(), pid: process.pid, cli }, env)
  const [file = '', ...rest] = plan.argv
  const res = spawnSync(file, rest, { stdio: 'inherit', env })
  if (res.error !== undefined) throw new Error(`${file}: ${res.error.message}`)
  return res.status ?? 1
}
