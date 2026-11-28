// The commands that start an agent: `run` (in this pane, with the workspace
// around it), `launch` (from a terminal, in a session of its own) and
// `spawn` (in a worktree of its own, in a window of its own).

import { runAgent } from '../agentRun.ts'
import { CLI, WorkspaceError } from '../kit.ts'
import { runLaunch } from '../launch.ts'
import { spawn as spawnAgent, spawnDone } from '../spawn.ts'
import { needs } from './command.ts'
import type { Handler } from './command.ts'

// The agent's run lasts as long as the agent; its exit code is this one's.
export const run: Handler = (a, d) => ({ lasts: () => runAgent(a, d.run) })

// Its words are the agent's own: the command line left them unread.
export const launch: Handler = (a, { adapters }) => {
  const list = needs(adapters, 'launch')
  return { lasts: async () => runLaunch(a.rest, CLI, list) }
}

export const spawn: Handler = (a, { t, adapters }) => {
  const branch = a.rest[0]
  if (branch === undefined) throw new WorkspaceError('spawn needs a branch: tmux-workspace spawn <branch> [--agent NAME] [-- command]')
  const pane = a.pane ?? t(['display-message', '-p', '#{pane_id}']).trim()
  if (a.done) return spawnDone(t, { branch, pane })
  return spawnAgent(t, { branch, pane, cli: CLI, adapters: needs(adapters, 'spawn'), ...(a.agent === undefined ? {} : { agent: a.agent }), ...(a.agentCommand === undefined ? {} : { command: a.agentCommand }) })
}
