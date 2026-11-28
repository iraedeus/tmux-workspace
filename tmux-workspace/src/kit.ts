// What the core and the adapters share: where tmux-workspace lives and keeps
// its state, its version, its error, and shell quoting. An adapter takes from
// the core only this, tmux.ts and `run` (test/boundaries.spec.ts).

import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** The tmux-workspace folder: the command, the adapters, the default config. */
export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

/** The tmux-workspace command, as tmux and the agents' hooks run it. */
export const CLI = join(ROOT, 'cli', 'tmux-workspace')

/** A failure to tell the person as it is: what went wrong, in a line. */
export class WorkspaceError extends Error {}

/** tmux-workspace's state folder: layouts, the registry, the events files, the adapters' folders. */
export function stateDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'tmux-workspace')
}

/** tmux-workspace's version: its Claude Code plugin's, the one place it is kept. */
export function version(): string {
  try {
    return String((JSON.parse(readFileSync(join(ROOT, '.claude-plugin', 'plugin.json'), 'utf8')) as { version?: unknown }).version ?? '?')
  } catch {
    return '?'
  }
}

/** `s` as one word for sh: as it is when it is safe so, else single-quoted. */
export function shellQuote(s: string): string {
  return /^[A-Za-z0-9_./%:=@+-]+$/.test(s) ? s : `'${s.replaceAll("'", `'\\''`)}'`
}

/** Whether a program `name` is in one of $PATH's folders. */
export function onPath(name: string, env: NodeJS.ProcessEnv): boolean {
  return (env.PATH ?? '').split(':').some(d => d !== '' && existsSync(join(d, name)))
}

/** How a line of doctor's report stands. */
export type Mark = 'ok' | 'warn' | 'fail'

/** One line of doctor's report: how it stands, what, and what to do when it is not ok. */
export type DoctorLine = { mark: Mark; text: string; fix?: string }

/** What doctor tells an adapter of tmux-workspace itself: this copy's version and command. */
export type CoreFacts = { version: string; cli: string }

/**
 * An agent's adapter, as the core sees it: each describes itself in its own
 * folder (adapters/<name>/adapter.ts), and adapters/index.ts lists them. The
 * core knows no agent by name: `adapter`, `launch`, `setup` and `doctor`
 * take the list.
 */
export type Adapter<Facts = unknown> = {
  /** The adapter's name: `adapter install <name>`, its state folder, setup's record. */
  name: string
  /** The agent's name for people: doctor's lines, setup's questions. */
  label: string
  /** The agent's command: looked for on PATH, a function in shell.sh, `launch <command>`. */
  command: string
  /**
   * The agent's version tmux-workspace is checked with (test/live-checks.md):
   * doctor warns about another major or minor version of it.
   */
  testedWith?: string
  /** Whether the agent is on this machine: on PATH, or its own folder there. */
  isPresent(env: NodeJS.ProcessEnv): boolean
  /** Whether the agent's command line `args` is no session (`codex exec`, `claude -p`): launch runs it as it is. */
  isNoSession(args: readonly string[]): boolean
  /** `adapter install <name>`: puts the adapter into the agent's config; answers what it did. */
  install?(env: NodeJS.ProcessEnv): string
  /** `adapter remove <name>`: takes it out again. */
  remove?(env: NodeJS.ProcessEnv): string
  /** For an adapter the agent installs itself: what `adapter install|remove` says to do instead. */
  installHint?: string
  /**
   * The tmux session environment the agent needs, set in every session launch
   * starts: a session may get another agent's window (spawn opens its
   * windows in the pane's session).
   */
  sessionEnv?: Readonly<Record<string, string>>
  /** For `tmux-workspace help`: where `adapter install` writes, as "Codex: $CODEX_HOME, default ~/.codex". */
  installsTo?: string
  /** Setup's step for it, when it has one: the file `install` changes. */
  setup?: {
    path(env: NodeJS.ProcessEnv): string
    isInstalled(env: NodeJS.ProcessEnv): boolean
    question(env: NodeJS.ProcessEnv): string
    /** The file at `path`, as text, without the adapter's part: for undo when the file changed since setup. */
    takeOut(path: string): string
  }
  /** doctor: what it finds of the adapter on the machine, and its report's lines from that (pure). */
  doctor: {
    gather(env: NodeJS.ProcessEnv): Facts
    lines(facts: Facts, core: CoreFacts): DoctorLine[]
  }
}
