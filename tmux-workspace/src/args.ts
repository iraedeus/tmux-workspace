// The command line, read once: the command, its words and its options.

import { WorkspaceError } from './kit.ts'

/** A command line, read: the command, its words, and its options. */
export type Parsed = {
  command: string
  rest: string[]
  main?: string
  pane?: string
  client?: string
  at: 'centre' | 'pane'
  vars: Record<string, string>
  /** Answer on the tmux status line, not on stdout: for key bindings and the menu. */
  quiet: boolean
  /** keys: wait for a key before leaving (in a popup). */
  wait: boolean
  /** attach, run: which agent the pane runs (`claude-code`, `codex`): {agent} in block commands. */
  agent?: string
  /** run: the agent's command line, everything after `--`. */
  agentCommand?: string[]
  /** run: send no git.change from watching the repository. */
  noGit: boolean
  /** watch: from the file's start, not from now. */
  since: 'now' | 'start'
  /** watch: say where the events file is, and go. */
  path: boolean
  /** setup: yes to every question. */
  yes: boolean
  /** setup: put back what setup did. */
  undo: boolean
  /** spawn: take the worktree away instead. */
  done: boolean
}

function none(): Parsed {
  return { command: '', rest: [], vars: {}, quiet: false, wait: false, noGit: false, at: 'centre', since: 'now', path: false, yes: false, undo: false, done: false }
}

/** Reads a command line's options: every word starting with -- is one, up to `--`, after which the agent's command follows. */
export function parseArgs(argv: readonly string[]): Parsed {
  const out = none()
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? ''
    const value = () => {
      const v = argv[++i]
      if (v === undefined) throw new WorkspaceError(`${a} needs a value`)
      return v
    }
    if (a === '--') {
      out.agentCommand = argv.slice(i + 1)
      break
    }
    if (a === '--quiet') out.quiet = true
    else if (a === '--no-git') out.noGit = true
    else if (a === '--agent') {
      const agent = value()
      if (!/^[a-z][a-z0-9-]*$/.test(agent)) throw new WorkspaceError(`--agent takes a name of lowercase letters, digits and -, not "${agent}"`)
      out.agent = agent
    }
    else if (a === '--wait') out.wait = true
    else if (a === '--yes') out.yes = true
    else if (a === '--undo') out.undo = true
    else if (a === '--done') out.done = true
    else if (a === '--path') out.path = true
    else if (a === '--since') {
      const since = value()
      if (since !== 'now' && since !== 'start') throw new WorkspaceError(`--since takes now or start, not "${since}"`)
      out.since = since
    }
    else if (a === '--main') out.main = value()
    else if (a === '--pane') out.pane = value()
    else if (a === '--client') out.client = value()
    else if (a === '--at') {
      const at = value()
      if (at !== 'centre' && at !== 'pane') throw new WorkspaceError(`--at takes centre or pane, not "${at}"`)
      out.at = at
    }
    else if (a === '--set') {
      const pair = value()
      const at = pair.indexOf('=')
      if (at <= 0) throw new WorkspaceError(`--set takes name=value, not "${pair}"`)
      out.vars[pair.slice(0, at)] = pair.slice(at + 1)
    } else if (a.startsWith('--')) throw new WorkspaceError(`unknown option ${a}`)
    else if (out.command === '') out.command = a
    else out.rest.push(a)
  }
  return out
}

/**
 * Reads the tmux-workspace command's line: `--version` first is `version`;
 * `launch`'s words are the agent's own, none of them read as an option here.
 */
export function parseCommandLine(argv: readonly string[]): Parsed {
  if (argv[0] === 'launch') return { ...none(), command: 'launch', rest: argv.slice(1) }
  return parseArgs(argv.map((a, i) => (i === 0 && a === '--version' ? 'version' : a)))
}
