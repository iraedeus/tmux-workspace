// Putting the Antigravity adapter's entry into Antigravity's hooks.json and
// taking it out again, leaving the other entries as they were.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

import { ROOT } from '../../src/config.ts'
import { WorkspaceError } from '../../src/workspace.ts'
import { addHooks, removeHooks } from './antigravity.ts'
import type { HooksFile } from './antigravity.ts'

/** Antigravity's global hooks.json, which agy and its backend share. */
export function hooksPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.HOME || homedir(), '.gemini', 'config', 'hooks.json')
}

export function readHooks(path: string): HooksFile {
  if (!existsSync(path)) return {}
  try {
    // agy reads a file with a byte order mark; so does this.
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8').replace(/^﻿/, ''))
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('not an object')
    return parsed as HooksFile
  } catch {
    throw new WorkspaceError(`${path} is not a hooks file this can read: fix it or move it away first`)
  }
}

function writeHooks(path: string, file: HooksFile): void {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.tmux-workspace-${process.pid}`
  writeFileSync(tmp, `${JSON.stringify(file, null, 2)}\n`)
  renameSync(tmp, path)
}

export function installAntigravity(env: NodeJS.ProcessEnv = process.env, hook = join(ROOT, 'adapters', 'antigravity', 'hook')): string {
  const path = hooksPath(env)
  writeHooks(path, addHooks(readHooks(path), hook))
  return `added the workspace's hooks to ${path}: agy started in tmux attaches its pane (see them with /hooks in agy)`
}

export function removeAntigravity(env: NodeJS.ProcessEnv = process.env): string {
  const path = hooksPath(env)
  if (!existsSync(path)) return `${path} is not there: nothing to take out`
  writeHooks(path, removeHooks(readHooks(path)))
  return `took the workspace's hooks out of ${path}`
}
