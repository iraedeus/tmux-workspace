// `launch`: an agent started from a terminal goes into a session of its own
// on the workspace's tmux server, kept out of sight, so it looks as it does
// without tmux and the workspace can place blocks around it; every agent
// launched so shares the one server. Inside tmux, outside a terminal, or for
// a subcommand that is no session (codex exec, claude -p), it runs as it is.

import { spawnSync } from 'node:child_process'

import type { Adapter } from './kit.ts'
import { runSession } from './session.ts'
import type { Session } from './session.ts'
import { serverArgs } from './tmux.ts'

/** tmux's -e for every adapter's session environment, each name once. */
function sessionEnv(adapters: readonly Adapter[]): string[] {
  const all = new Map<string, string>()
  for (const a of adapters) for (const [k, v] of Object.entries(a.sessionEnv ?? {})) all.set(k, v)
  return [...all].flatMap(([k, v]) => ['-e', `${k}=${v}`])
}

export type LaunchContext = { inTmux: boolean; isTty: boolean; cwd: string; pid: number; cli: string }

export type LaunchPlan = { kind: 'plain' | 'run'; argv: string[] } | { kind: 'tmux'; session: Session }

/**
 * What launching `agent` with `args` does: runs it as it is, starts it in a
 * new session on the workspace's server, or, for an agent with no adapter,
 * hands it to `run` (which starts the session and follows the agent itself).
 */
export function launchPlan(agent: string, args: readonly string[], c: LaunchContext, env: NodeJS.ProcessEnv, adapters: readonly Adapter[]): LaunchPlan {
  const known = adapters.find(a => a.command === agent)
  if (c.inTmux || !c.isTty || known?.isNoSession(args) === true) return { kind: 'plain', argv: [agent, ...args] }
  if (known === undefined) return { kind: 'run', argv: [c.cli, 'run', '--agent', agent, '--', agent, ...args] }
  return {
    kind: 'tmux',
    session: { socket: serverArgs(env), name: `${agent}-${c.pid}`, cwd: c.cwd, env: sessionEnv(adapters), command: [agent, ...args] },
  }
}

/** Runs `tmux-workspace launch <agent> [args…]` from this process; answers the exit code. */
export async function runLaunch(argv: readonly string[], cli: string, adapters: readonly Adapter[], env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const [agent, ...args] = argv
  if (agent === undefined || agent === '') throw new Error(`launch needs an agent: tmux-workspace launch ${[...adapters.map(a => a.command), '<command>'].join('|')} [args…]`)
  const plan = launchPlan(agent, args, { inTmux: Boolean(env.TMUX), isTty: process.stdin.isTTY === true && process.stdout.isTTY === true, cwd: process.cwd(), pid: process.pid, cli }, env, adapters)
  if (plan.kind === 'tmux') return runSession(plan.session, env)
  const [file = '', ...rest] = plan.argv
  const res = spawnSync(file, rest, { stdio: 'inherit', env })
  if (res.error !== undefined) throw new Error(`${file}: ${res.error.message}`)
  return res.status ?? 1
}
