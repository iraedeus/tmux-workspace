// The config in force: the plugins' blocks, the default config over them, and
// the person's config over that (config.ts says how the layers go together).

import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'

import { buildConfig, ConfigError, DEFAULT_CONFIG, userConfigPath } from './config.ts'
import type { Config } from './config.ts'
import { BUNDLED, bundledRoots, loadPlugins } from './plugins.ts'
import type { Plugin } from './plugins.ts'
import { readRegistry, registryPath } from './registry.ts'
import { parseToml } from './toml.ts'
import type { TomlTable } from './toml.ts'

/** Where the default config and the bundled plugins are: tests point elsewhere. */
export type Sources = { defaults: string; bundled: string }

/** Where a plugin came from: tmux-workspace's own, `plugin add`, or the config's `[[plugin]]`. */
export type Source = 'bundled' | 'registry' | 'config'

export type Found = { plugin: Plugin; source: Source }

function read(path: string): TomlTable {
  try {
    return parseToml(readFileSync(path, 'utf8'))
  } catch (err) {
    throw new ConfigError(`${path}: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/** The folders a config's `[[plugin]]` entries name: `~` is home, a relative path is from the config's folder. */
function configPlugins(doc: TomlTable | undefined, file: string): string[] {
  const raw = doc?.plugin
  if (raw === undefined) return []
  if (!Array.isArray(raw)) throw new ConfigError(`${file}: plugin: must be written [[plugin]]`)
  return raw.map((entry, i) => {
    const path = (entry as TomlTable | undefined)?.path
    if (typeof path !== 'string' || path === '') throw new ConfigError(`${file}: [[plugin]] ${i + 1}.path: must be the plugin's folder, as a string`)
    const home = path === '~' || path.startsWith('~/') ? join(homedir(), path.slice(1)) : path
    return isAbsolute(home) ? home : join(dirname(file), home)
  })
}

/**
 * The config in force. Plugins come from three places, in order: the bundled
 * ones, the registry, the config's `[[plugin]]`s; a later one of a name takes
 * an earlier one's place. A person's config with `[workspace] defaults =
 * false` stands alone: neither the default config nor the bundled plugins go
 * under it. `path` is the file an error is in: the person's, else the
 * default. Warnings are what was left out and why: a broken plugin, a clash.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env, sources: Sources = { defaults: DEFAULT_CONFIG, bundled: BUNDLED }): {
  config: Config
  path: string
  warnings: string[]
  plugins: Found[]
} {
  const user = userConfigPath(env)
  const mine = existsSync(user) ? read(user) : undefined
  const ws = mine?.workspace
  const alone = typeof ws === 'object' && ws !== null && !Array.isArray(ws) && (ws as TomlTable).defaults === false
  // [[plugin]] says where plugins are, not what the config is: the layers go without it.
  const layers = [...(alone ? [] : [read(sources.defaults)]), ...(mine === undefined ? [] : [mine])].map(({ plugin: _, ...rest }) => rest)
  const path = mine === undefined ? sources.defaults : user
  const warnings: string[] = []
  const byName = new Map<string, Found>()
  const take = (roots: readonly string[], source: Source) => {
    const found = loadPlugins(roots)
    warnings.push(...found.warnings)
    for (const plugin of found.plugins) {
      byName.delete(plugin.name)
      byName.set(plugin.name, { plugin, source })
    }
  }
  if (!alone) take(bundledRoots(sources.bundled), 'bundled')
  take(
    readRegistry(registryPath(env)).map(e => e.root),
    'registry',
  )
  take(configPlugins(mine, user), 'config')
  const plugins = [...byName.values()]
  try {
    const built = buildConfig(
      plugins.map(f => f.plugin),
      layers,
    )
    return { config: built.config, path, warnings: [...warnings, ...built.warnings], plugins }
  } catch (err) {
    throw new ConfigError(`${path}: ${err instanceof Error ? err.message : String(err)}`)
  }
}
