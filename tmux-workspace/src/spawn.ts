// `spawn`: an agent in a git worktree of its own, beside the repository
// (`../<repo>.<branch>`), in a tmux window of its own, run through `run`; and
// `spawn --done`, which takes a clean worktree away with its windows and
// leaves the branch.

import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

import { shellQuote, WorkspaceError } from './kit.ts'
import type { Adapter } from './kit.ts'
import type { Tmux } from './tmux.ts'

/** The worktree of `branch` for the repository at `root`: beside it, the branch's `/` as `-`. */
export function worktreeDir(root: string, branch: string): string {
  return join(dirname(root), `${basename(root)}.${branch.replaceAll('/', '-')}`)
}

function git(cwd: string, args: string[]): string {
  try {
    return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  } catch (err) {
    const stderr = String((err as { stderr?: unknown }).stderr ?? '').trim()
    throw new WorkspaceError(stderr.replace(/^fatal: /, '') || `git ${args.join(' ')} failed`)
  }
}

/** The repository the pane works in: its main worktree's folder (a worktree's own repository's), and where the pane is. */
function repositoryOf(t: Tmux, pane: string): { root: string; cwd: string } {
  const cwd = t(['display-message', '-p', '-t', pane, '#{pane_current_path}']).trim()
  try {
    execFileSync('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], { stdio: 'ignore' })
  } catch {
    throw new WorkspaceError(`${cwd} is not a git repository: spawn makes a worktree of one`)
  }
  const common = git(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  const root = basename(common) === '.git' ? dirname(common) : git(cwd, ['rev-parse', '--show-toplevel'])
  return { root, cwd }
}

/** The windows whose panes work in `dir`, or below it. */
function windowsIn(t: Tmux, dir: string): string[] {
  const ids = t(['list-panes', '-a', '-F', '#{window_id}\t#{pane_current_path}'])
    .split('\n')
    .map(l => l.split('\t'))
    .filter(([, path]) => path === dir || (path ?? '').startsWith(`${dir}/`))
    .map(([id]) => id ?? '')
  return [...new Set(ids)].filter(id => id !== '')
}

/** `adapters`: an agent with an adapter starts with the adapter's command; another runs as its own name. */
export type SpawnOptions = { branch: string; pane: string; agent?: string; command?: readonly string[]; cli: string; adapters: readonly Adapter[] }

/**
 * Makes `branch`'s worktree (a branch already there is taken as it is, a new
 * one starts at the pane's HEAD) and opens a window there that runs the agent
 * through `run`: the one named, else the pane's. A worktree there already
 * with a window is only shown.
 */
export function spawn(t: Tmux, o: SpawnOptions): string {
  const { root, cwd } = repositoryOf(t, o.pane)
  const dir = worktreeDir(root, o.branch)
  const name = `${basename(root)}:${o.branch}`
  const agent = o.agent ?? t(['show-options', '-p', '-qv', '-t', o.pane, '@ws-var-agent']).trim()
  // An agent it knows not runs as its own name: `run` names an agent after its command.
  const command = o.command !== undefined && o.command.length > 0 ? [...o.command] : agent === '' ? [] : [o.adapters.find(a => a.name === agent)?.command ?? agent]
  if (command.length === 0) throw new WorkspaceError(`spawn: which agent? The pane runs none: --agent ${o.adapters.map(a => a.name).join('|')}, or -- <command>`)
  if (existsSync(dir)) {
    const open = windowsIn(t, dir)
    if (open.length > 0) {
      t(['select-window', '-t', open[0] ?? ''])
      return `${dir} is there already: its window is ${name}`
    }
  } else {
    const isBranch = (() => {
      try {
        execFileSync('git', ['-C', root, 'show-ref', '--verify', '--quiet', `refs/heads/${o.branch}`])
        return true
      } catch {
        return false
      }
    })()
    if (isBranch) git(root, ['worktree', 'add', dir, o.branch])
    else git(cwd, ['worktree', 'add', '-b', o.branch, dir])
  }
  const run = [o.cli, 'run', ...(agent === '' ? [] : ['--agent', agent]), '--', ...command].map(shellQuote).join(' ')
  // Right after the pane's window, in its session.
  const window = t(['display-message', '-p', '-t', o.pane, '#{window_id}']).trim()
  t(['new-window', '-a', '-t', window, '-n', name, '-c', dir, run])
  return `${name}: ${dir}, ${command.join(' ')} running`
}

/** Takes `branch`'s worktree away with its windows, if nothing in it is uncommitted; the branch stays. */
export function spawnDone(t: Tmux, o: Pick<SpawnOptions, 'branch' | 'pane'>): string {
  const { root } = repositoryOf(t, o.pane)
  const dir = worktreeDir(root, o.branch)
  if (!existsSync(dir)) throw new WorkspaceError(`no worktree of ${o.branch} at ${dir}`)
  if (git(dir, ['status', '--porcelain']) !== '') throw new WorkspaceError(`${dir} has uncommitted changes: commit or drop them first`)
  for (const w of windowsIn(t, dir)) t(['kill-window', '-t', w])
  git(root, ['worktree', 'remove', dir])
  return `took away ${dir} and its windows; the branch ${o.branch} stays`
}
