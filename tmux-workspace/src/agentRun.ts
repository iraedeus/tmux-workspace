// `run`: the adapter for any agent's CLI, which tells the workspace nothing of
// itself. It runs the agent in this pane and does what an adapter does around
// it: attach when it starts, git.change when the repository changes, detach
// when it ends. Outside tmux it starts a tmux session to do that in.
//
//   tmux-workspace run [--agent NAME] [--no-git] -- <command> [args…]

import { spawn } from 'node:child_process'
import { constants } from 'node:os'
import { basename } from 'node:path'

import type { Parsed } from './args.ts'
import { watchGit } from './gitWatch.ts'
import { CLI, WorkspaceError } from './kit.ts'
import { runSession } from './session.ts'
import { runner, serverArgs } from './tmux.ts'
import type { Tmux } from './tmux.ts'

/** The agent's name from its command: `codex` for `/usr/bin/codex`. */
export function agentName(command: string): string {
  const name = basename(command).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^[^a-z]+|-+$/g, '')
  return name === '' ? 'agent' : name
}

/** The exit code a shell gives a command that ended so: 128 + the signal's number. */
export function exitCode(code: number | null, signal: NodeJS.Signals | null): number {
  if (code !== null) return code
  return 128 + (signal === null ? 0 : (constants.signals[signal] ?? 0))
}

/**
 * Runs the agent of the command line `args` with the workspace around it;
 * answers its exit code. `run`: how it tells the workspace (attach, events,
 * detach), as the tmux-workspace command would.
 */
export async function runAgent(args: Parsed, run: (argv: readonly string[], t: Tmux) => string, env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const command = args.agentCommand ?? []
  const [file, ...rest] = command
  if (file === undefined) throw new WorkspaceError("run needs the agent's command after --, as: tmux-workspace run -- codex")
  const agent = args.agent ?? agentName(file)

  if (!env.TMUX || !env.TMUX_PANE) {
    // A tmux session to run in; the same command does the rest from inside it.
    const socket = serverArgs(env)
    const inner = [CLI, 'run', '--agent', agent, ...(args.noGit ? ['--no-git'] : []), '--', ...command]
    try {
      return await runSession({ socket, name: `${agent}-${process.pid}`, cwd: process.cwd(), env: [], command: inner }, env)
    } catch (err) {
      throw new WorkspaceError(`run outside tmux starts a tmux session: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const pane = env.TMUX_PANE
  const t = runner(env)
  // The agent owns the screen: a word from the workspace goes to the status line.
  const ws = (words: string[]) => {
    try {
      run([...words, '--main', pane], t)
    } catch (err) {
      try {
        t(['display-message', '-d', '5000', `tmux-workspace: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`])
      } catch {
        // No client to tell.
      }
    }
  }

  // The agent first, so it comes up at once; the blocks come up around it.
  const child = spawn(file, rest, { stdio: 'inherit', env })
  // Watching before attaching: a change while attach runs waits for it, not lost.
  const watcher = args.noGit ? null : watchGit(process.cwd(), () => ws(['event', 'git.change']))
  ws(['attach', '--agent', agent])

  // Ctrl+C and Ctrl+\ are the agent's: it gets them from the terminal, and decides.
  const ignore = () => undefined
  process.on('SIGINT', ignore)
  process.on('SIGQUIT', ignore)
  // The pane closed or someone ended this: so does the agent, and then this.
  for (const sig of ['SIGHUP', 'SIGTERM'] as const) process.on(sig, () => child.kill(sig))

  return new Promise(resolve => {
    let isDone = false
    const finish = (code: number) => {
      if (isDone) return
      isDone = true
      watcher?.close()
      ws(['detach'])
      resolve(code)
    }
    child.on('error', err => {
      process.stderr.write(`tmux-workspace: cannot run ${file}: ${err.message}\n`)
      finish(127)
    })
    child.on('exit', (code, signal) => finish(exitCode(code, signal)))
  })
}
