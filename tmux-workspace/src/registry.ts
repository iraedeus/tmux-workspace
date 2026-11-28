// The registry: the plugins added with `tmux-workspace plugin add`, by name and
// folder, in the state folder. A plugin added again from a new folder (a new
// version in Claude Code's cache, say) takes the old one's place.

import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

import { withLock } from './lock.ts'
import { readPlugin } from './plugins.ts'
import type { Plugin } from './plugins.ts'

export const REGISTRY_VERSION = 1

export type RegistryEntry = { name: string; root: string }

/** Where the registry is: the state folder's plugins.json. */
export function registryPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'tmux-workspace', 'plugins.json')
}

/** The registry's entries, oldest first; none when it is not there or does not read. */
export function readRegistry(path: string): RegistryEntry[] {
  let doc: unknown
  try {
    doc = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return []
  }
  const list = (doc as { plugins?: unknown }).plugins
  if (!Array.isArray(list)) return []
  return list.filter((e): e is RegistryEntry => typeof e?.name === 'string' && typeof e?.root === 'string').map(e => ({ name: e.name, root: e.root }))
}

/** Written to a file beside it and renamed over it: a reader sees the old registry or the new one. */
function writeRegistry(path: string, entries: readonly RegistryEntry[]): void {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, `${JSON.stringify({ version: REGISTRY_VERSION, plugins: entries }, null, 2)}\n`)
  renameSync(tmp, path)
}

function real(path: string): string {
  const abs = resolve(path)
  return existsSync(abs) ? realpathSync(abs) : abs
}

/**
 * Adds the plugin in folder `root`, its manifest read first: one that does not
 * read is refused (PluginError) and the registry stays as it was. A plugin of
 * that name already there is replaced; the same folder again changes nothing.
 */
export function addPlugin(path: string, root: string): { plugin: Plugin; was?: string; isSame: boolean } {
  const folder = real(root)
  const plugin = readPlugin(folder)
  mkdirSync(dirname(path), { recursive: true })
  return withLock(`${path}.lock`, () => {
    const entries = readRegistry(path)
    const at = entries.findIndex(e => e.name === plugin.name)
    const was = entries[at]?.root
    if (was === folder) return { plugin, was, isSame: true }
    const next = at < 0 ? [...entries, { name: plugin.name, root: folder }] : entries.map((e, i) => (i === at ? { name: plugin.name, root: folder } : e))
    writeRegistry(path, next)
    return { plugin, ...(was === undefined ? {} : { was }), isSame: false }
  })
}

/** Takes the plugin named `name` out; false when it was not there. */
export function removePlugin(path: string, name: string): boolean {
  if (!existsSync(path)) return false
  return withLock(`${path}.lock`, () => {
    const entries = readRegistry(path)
    if (!entries.some(e => e.name === name)) return false
    writeRegistry(
      path,
      entries.filter(e => e.name !== name),
    )
    return true
  })
}
