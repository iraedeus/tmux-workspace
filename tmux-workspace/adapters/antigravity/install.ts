// Putting the Antigravity adapter's entry into Antigravity's hooks.json and
// taking it out again, leaving the other entries as they were.

import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { ROOT } from '../../src/kit.ts'
import { readHooksFile, writeHooksFile } from '../lib/hooksFile.ts'
import { addHooks, removeHooks } from './antigravity.ts'
import type { HooksFile } from './antigravity.ts'

/** The hook agy runs: this copy's. */
export const HOOK = join(ROOT, 'adapters', 'antigravity', 'hook')

/** Antigravity's own folder, where it is looked for: ~/.gemini. */
export function agyHome(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.HOME || homedir(), '.gemini')
}

/** Antigravity's global hooks.json, which agy and its backend share. */
export function hooksPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(agyHome(env), 'config', 'hooks.json')
}

export function readHooks(path: string): HooksFile {
  // agy reads a file with a byte order mark; so does this.
  return readHooksFile<HooksFile>(path, { bom: true })
}

export function installAntigravity(env: NodeJS.ProcessEnv = process.env, hook = HOOK): string {
  const path = hooksPath(env)
  writeHooksFile(path, addHooks(readHooks(path), hook))
  return `added the workspace's hooks to ${path}: agy started in tmux attaches its pane (see them with /hooks in agy)`
}

export function removeAntigravity(env: NodeJS.ProcessEnv = process.env): string {
  const path = hooksPath(env)
  if (!existsSync(path)) return `${path} is not there: nothing to take out`
  writeHooksFile(path, removeHooks(readHooks(path)))
  return `took the workspace's hooks out of ${path}`
}
