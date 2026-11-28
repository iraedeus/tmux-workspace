// Plugins: a folder with a workspace.toml that names the plugin and the blocks
// it brings. The workspace reads them, then the config over them (config.ts).
// A plugin that is broken or gone is a warning, so one bad plugin does not
// take the workspace down with it.

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { ConfigError, parseBlock, ROOT } from './config.ts'
import { parseToml } from './toml.ts'
import type { TomlTable, TomlValue } from './toml.ts'

/** The manifest's file name, in the plugin's folder. */
export const MANIFEST = 'workspace.toml'

/** The plugin API this tmux-workspace speaks: what a manifest says in `api`. */
export const PLUGIN_API = 1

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

/** A plugin from its manifest's text; `root` is its folder, `path` the manifest's, for errors. */
export function parseManifest(source: string, root: string, path: string): Plugin {
  try {
    const doc = parseToml(source)
    unknownKeys('manifest', doc, ['plugin', 'block'])
    const p = table('[plugin]', doc.plugin)
    unknownKeys('[plugin]', p, PLUGIN_KEYS)
    const name = text('[plugin].name', p.name) ?? fail('[plugin].name', 'is missing')
    if (!/^[A-Za-z0-9_-]+$/.test(name)) fail('[plugin].name', 'may hold letters, digits, - and _ only')
    const api = p.api ?? PLUGIN_API
    if (typeof api !== 'number' || !Number.isInteger(api)) fail('[plugin].api', 'must be a whole number')
    if (api !== PLUGIN_API) fail('[plugin].api', `needs api ${api}; this tmux-workspace has ${PLUGIN_API}`)
    const version = text('[plugin].version', p.version)
    const description = text('[plugin].description', p.description)
    const raw = doc.block ?? []
    if (!Array.isArray(raw)) fail('block', 'must be written [[block]]')
    const blocks = raw.map((entry, i) => {
      const t = table(`[[block]] ${i + 1}`, entry)
      parseBlock(`[[block]] ${typeof t.name === 'string' ? `"${t.name}"` : i + 1}`, t)
      return t
    })
    return { name, ...(version === undefined ? {} : { version }), ...(description === undefined ? {} : { description }), root, manifest: path, blocks }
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

/** The folder of the plugins that come with tmux-workspace. */
export const BUNDLED = join(ROOT, 'plugins')

/** The bundled plugins' folders: each folder of `plugins/` with a manifest, by name. */
export function bundledRoots(dir: string = BUNDLED): string[] {
  let names: string[]
  try {
    names = readdirSync(dir).sort()
  } catch {
    return []
  }
  return names.map(n => join(dir, n)).filter(d => existsSync(join(d, MANIFEST)))
}
