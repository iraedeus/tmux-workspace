// Putting the Codex adapter's hooks into Codex's own hooks.json and taking
// them out again, leaving every other hook there as it was.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

import { ROOT } from '../../src/config.ts'
import { WorkspaceError } from '../../src/workspace.ts'
import { addHooks, removeHooks } from './codex.ts'
import type { HooksFile } from './codex.ts'

/** Codex's user hooks.json: in $CODEX_HOME, by default ~/.codex. */
export function hooksPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.CODEX_HOME || join(homedir(), '.codex'), 'hooks.json')
}

export function readHooks(path: string): HooksFile {
  if (!existsSync(path)) return {}
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('not an object')
    return parsed as HooksFile
  } catch {
    throw new WorkspaceError(`${path} is not a hooks file this can read: fix it or move it away first`)
  }
}

function writeHooks(path: string, file: HooksFile): void {
  mkdirSync(dirname(path), { recursive: true })
  // Whole or not at all: Codex may read it at any moment.
  const tmp = `${path}.tmux-workspace-${process.pid}`
  writeFileSync(tmp, `${JSON.stringify(file, null, 2)}\n`)
  renameSync(tmp, path)
}

export function installCodex(env: NodeJS.ProcessEnv = process.env, hook = join(ROOT, 'adapters', 'codex', 'hook')): string {
  const path = hooksPath(env)
  writeHooks(path, addHooks(readHooks(path), hook))
  return [
    `added the workspace's hooks to ${path}`,
    'Codex skips hooks until they are trusted: in Codex, run /hooks and trust the four tmux-workspace ones.',
  ].join('\n')
}

export function removeCodex(env: NodeJS.ProcessEnv = process.env): string {
  const path = hooksPath(env)
  if (!existsSync(path)) return `${path} is not there: nothing to take out`
  writeHooks(path, removeHooks(readHooks(path)))
  return `took the workspace's hooks out of ${path}`
}
