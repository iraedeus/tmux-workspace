// What the core and the adapters share: where tmux-workspace lives and keeps
// its state, its version, its error, and shell quoting. An adapter takes from
// the core only this, tmux.ts and `run` (test/boundaries.spec.ts).

import { readFileSync } from 'node:fs'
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
