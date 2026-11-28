// Plugins: a folder with a workspace.toml that names the plugin and the blocks
// it brings. The workspace reads them, then the config over them (config.ts).
// A plugin that is broken or gone is a warning, so one bad plugin does not
// take the workspace down with it.

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { ConfigError, isEventName, parseBlock } from './config.ts'
import { parseToml } from './toml.ts'
import type { TomlTable, TomlValue } from './toml.ts'

/** The manifest's file name, in the plugin's folder. */
export const MANIFEST = 'workspace.toml'

/**
 * The plugin APIs this tmux-workspace speaks, oldest to newest: a manifest's
 * `api` within them is read, one without `api` is taken for the newest.
 */
export type ApiRange = { oldest: number; newest: number }
export const PLUGIN_API: ApiRange = { oldest: 1, newest: 1 }

function speaks(range: ApiRange): string {
  return range.oldest === range.newest ? String(range.newest) : `${range.oldest} to ${range.newest}`
}

export type Plugin = {
  name: string
  version?: string
  description?: string
  /** Its folder: `{root}` in its blocks' commands. */
  root: string
  /** Its manifest's path, for messages. */
  manifest: string
  /** Its blocks' tables as written, each checked to read as a block. */
  blocks: TomlTable[]
  /** Its hooks: commands run in the background after the events they name. */
  hooks: { on: string[]; cmd: string }[]
}

export class PluginError extends Error {}

const PLUGIN_KEYS = ['name', 'version', 'description', 'api']

function fail(where: string, message: string): never {
  throw new PluginError(`${where}: ${message}`)
}

function text(where: string, v: TomlValue | undefined): string | undefined {
  if (v === undefined) return undefined
  if (typeof v !== 'string') fail(where, 'must be a string')
  return v
}

function table(where: string, v: TomlValue | undefined): TomlTable {
  if (v === undefined) return {}
  if (typeof v !== 'object' || Array.isArray(v)) fail(where, 'must be a table')
  return v as TomlTable
}

function unknownKeys(where: string, t: TomlTable, known: readonly string[]): void {
  for (const k of Object.keys(t)) if (!known.includes(k)) fail(`${where}.${k}`, `is not a setting (known: ${known.join(', ')})`)
}

/** A plugin from its manifest's text; `root` is its folder, `path` the manifest's, for errors; `apis` the plugin APIs read. */
export function parseManifest(source: string, root: string, path: string, apis: ApiRange = PLUGIN_API): Plugin {
  try {
    const doc = parseToml(source)
    unknownKeys('manifest', doc, ['plugin', 'block', 'hook'])
    const p = table('[plugin]', doc.plugin)
    unknownKeys('[plugin]', p, PLUGIN_KEYS)
    const name = text('[plugin].name', p.name) ?? fail('[plugin].name', 'is missing')
    if (!/^[A-Za-z0-9_-]+$/.test(name)) fail('[plugin].name', 'may hold letters, digits, - and _ only')
    const api = p.api ?? apis.newest
    if (typeof api !== 'number' || !Number.isInteger(api)) fail('[plugin].api', 'must be a whole number')
    if (api > apis.newest) fail('[plugin].api', `needs plugin API ${api}; this tmux-workspace speaks ${speaks(apis)}: update tmux-workspace`)
    if (api < apis.oldest) fail('[plugin].api', `is written for plugin API ${api}, which this tmux-workspace no longer speaks (it speaks ${speaks(apis)}): update the plugin`)
    const version = text('[plugin].version', p.version)
    const description = text('[plugin].description', p.description)
    const raw = doc.block ?? []
    if (!Array.isArray(raw)) fail('block', 'must be written [[block]]')
    const blocks = raw.map((entry, i) => {
      const t = table(`[[block]] ${i + 1}`, entry)
      parseBlock(`[[block]] ${typeof t.name === 'string' ? `"${t.name}"` : i + 1}`, t)
      return t
    })
    const rawHooks = doc.hook ?? []
    if (!Array.isArray(rawHooks)) fail('hook', 'must be written [[hook]]')
    const hooks = rawHooks.map((entry, i) => {
      const where = `[[hook]] ${i + 1}`
      const h = table(where, entry)
      unknownKeys(where, h, ['on', 'cmd'])
      const cmd = text(`${where}.cmd`, h.cmd) ?? fail(`${where}.cmd`, 'is missing')
      if (h.on === undefined) fail(`${where}.on`, 'is missing')
      if (!Array.isArray(h.on)) fail(`${where}.on`, 'must be a list of event names')
      const on = h.on.map(e => {
        if (typeof e !== 'string' || !isEventName(e)) fail(`${where}.on`, `"${String(e)}" is not an event name: lowercase words joined by dots`)
        return e
      })
      if (on.length === 0) fail(`${where}.on`, 'names no event')
      return { on, cmd }
    })
    return { name, ...(version === undefined ? {} : { version }), ...(description === undefined ? {} : { description }), root, manifest: path, blocks, hooks }
  } catch (err) {
    if (err instanceof PluginError || err instanceof ConfigError) throw new PluginError(`${path}: ${err.message}`)
    throw new PluginError(`${path}: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/** The plugin in folder `root`. */
export function readPlugin(root: string): Plugin {
  const path = join(root, MANIFEST)
  if (!existsSync(path)) throw new PluginError(`${root}: no ${MANIFEST}`)
  return parseManifest(readFileSync(path, 'utf8'), root, path)
}

/** The plugins in these folders, in order; a folder whose plugin is broken or gone is a warning. */
export function loadPlugins(roots: readonly string[]): { plugins: Plugin[]; warnings: string[] } {
  const plugins: Plugin[] = []
  const warnings: string[] = []
  for (const root of roots) {
    try {
      plugins.push(readPlugin(root))
    } catch (err) {
      warnings.push(err instanceof Error ? err.message : String(err))
    }
  }
  return { plugins, warnings }
}
