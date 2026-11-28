// The config in force: the plugins' blocks, the default config over them, and
// the person's config over that (config.ts says how the layers go together).

import { existsSync, readFileSync } from 'node:fs'

import { buildConfig, ConfigError, DEFAULT_CONFIG, userConfigPath } from './config.ts'
import type { Config } from './config.ts'
import { BUNDLED, bundledRoots, loadPlugins } from './plugins.ts'
import { parseToml } from './toml.ts'
import type { TomlTable } from './toml.ts'

/** Where the default config and the bundled plugins are: tests point elsewhere. */
export type Sources = { defaults: string; bundled: string }

function read(path: string): TomlTable {
  try {
    return parseToml(readFileSync(path, 'utf8'))
  } catch (err) {
    throw new ConfigError(`${path}: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/**
 * The config in force. A person's config with `[workspace] defaults = false`
 * stands alone: neither the default config nor the bundled plugins go under
 * it. `path` is the file an error is in: the person's, else the default.
 * Warnings are what was left out and why: a broken plugin, a clash.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env, sources: Sources = { defaults: DEFAULT_CONFIG, bundled: BUNDLED }): {
  config: Config
  path: string
  warnings: string[]
} {
  const user = userConfigPath(env)
  const mine = existsSync(user) ? read(user) : undefined
  const ws = mine?.workspace
  const alone = typeof ws === 'object' && ws !== null && !Array.isArray(ws) && (ws as TomlTable).defaults === false
  const layers = [...(alone ? [] : [read(sources.defaults)]), ...(mine === undefined ? [] : [mine])]
  const path = mine === undefined ? sources.defaults : user
  const found = loadPlugins(alone ? [] : bundledRoots(sources.bundled))
  try {
    const built = buildConfig(found.plugins, layers)
    return { config: built.config, path, warnings: [...found.warnings, ...built.warnings] }
  } catch (err) {
    throw new ConfigError(`${path}: ${err instanceof Error ? err.message : String(err)}`)
  }
}
