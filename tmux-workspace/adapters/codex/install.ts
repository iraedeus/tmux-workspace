// Putting the Codex adapter's hooks into Codex's own hooks.json and taking
// them out again, leaving every other hook there as it was.

import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { ROOT } from '../../src/kit.ts'
import { readHooksFile, writeHooksFile } from '../lib/hooksFile.ts'
import { addHooks, removeHooks } from './codex.ts'
import type { HooksFile } from './codex.ts'

/** The hook Codex runs: this copy's. */
export const HOOK = join(ROOT, 'adapters', 'codex', 'hook')

/** Codex's own folder, where it is looked for: $CODEX_HOME, by default ~/.codex ($HOME's). */
export function codexHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.CODEX_HOME || join(env.HOME || homedir(), '.codex')
}

/** Codex's user hooks.json: in $CODEX_HOME, by default ~/.codex. */
export function hooksPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.CODEX_HOME || join(homedir(), '.codex'), 'hooks.json')
}

export function readHooks(path: string): HooksFile {
  return readHooksFile<HooksFile>(path)
}

export function installCodex(env: NodeJS.ProcessEnv = process.env, hook = HOOK): string {
  const path = hooksPath(env)
  writeHooksFile(path, addHooks(readHooks(path), hook))
  return [
    `added the workspace's hooks to ${path}`,
    'Codex skips hooks until they are trusted: in Codex, run /hooks and trust the six tmux-workspace ones.',
  ].join('\n')
}

export function removeCodex(env: NodeJS.ProcessEnv = process.env): string {
  const path = hooksPath(env)
  if (!existsSync(path)) return `${path} is not there: nothing to take out`
  writeHooksFile(path, removeHooks(readHooks(path)))
  return `took the workspace's hooks out of ${path}`
}
