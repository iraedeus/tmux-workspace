// An agent's hooks.json, for the adapters that put their hooks in it: read
// as a JSON object, written whole or not at all, since the agent may read it
// at any moment.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { WorkspaceError } from '../../src/kit.ts'

/** The file as an object; none there, an empty one. `bom`: skip a byte order mark, as the agent does. */
export function readHooksFile<T extends object>(path: string, opts: { bom?: boolean } = {}): T {
  if (!existsSync(path)) return {} as T
  try {
    const text = readFileSync(path, 'utf8')
    const parsed: unknown = JSON.parse(opts.bom === true ? text.replace(/^﻿/, '') : text)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('not an object')
    return parsed as T
  } catch {
    throw new WorkspaceError(`${path} is not a hooks file this can read: fix it or move it away first`)
  }
}

/** The file as JSON text: two spaces, a newline at the end. */
export function hooksText(file: object): string {
  return `${JSON.stringify(file, null, 2)}\n`
}

/** Writes the file whole or not at all: the agent may read it at any moment. */
export function writeHooksFile(path: string, file: object): void {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.tmux-workspace-${process.pid}`
  writeFileSync(tmp, hooksText(file))
  renameSync(tmp, path)
}
