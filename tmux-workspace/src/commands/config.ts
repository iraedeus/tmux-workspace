// The config: `init` writes a short one of examples, `check` reads it and
// says what is wrong, `keys` lists every key it gives; `bind` and `unbind`
// set the look and keys it gives on the tmux server, and put them back.

import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { userConfigPath } from '../config.ts'
import { CLI, ROOT } from '../kit.ts'
import { loadConfig } from '../load.ts'
import { bind as bindLook, keysText, unbind as unbindLook } from '../workspace/look.ts'
import type { Handler } from './command.ts'

/** What `init` writes: a short config of examples, over the default one. */
const INIT_CONFIG = join(ROOT, 'config.init.toml')

export const init: Handler = () => {
  const to = userConfigPath()
  if (existsSync(to)) return `${to} is there already: nothing written`
  mkdirSync(dirname(to), { recursive: true })
  copyFileSync(INIT_CONFIG, to)
  return `wrote ${to}: it goes over the default config, so name only what you change`
}

export const check: Handler = () => {
  const { config, path, warnings } = loadConfig()
  const head =
    config.blocks.length === 0
      ? `${path}: no blocks: add a plugin with \`tmux-workspace plugin add <folder>\``
      : `${path}: ${config.blocks.length} block${config.blocks.length === 1 ? '' : 's'}, ${config.blocks.map(b => b.name).join(', ')}`
  return warnings.length === 0 ? head : [head, 'left out:', ...warnings.map(w => `  ${w}`)].join('\n')
}

export const keys: Handler = () => keysText(loadConfig().config)

export const bind: Handler = (_, { t }) => {
  const { config, path } = loadConfig()
  bindLook(t, config, CLI, path)
  return `prefix ${config.look.key} opens the workspace menu`
}

// It takes no config: one that does not read never keeps the look from coming back.
export const unbind: Handler = (_, { t }) => (unbindLook(t) ? 'the look and the key are back as they were' : 'nothing was bound')
