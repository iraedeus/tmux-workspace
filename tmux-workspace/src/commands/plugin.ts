// `plugin add <folder>`, `plugin remove <name>`, `plugin list`: the registry
// of plugins, and the server bound again so their keys come and go.

import { CLI, WorkspaceError } from '../kit.ts'
import { loadConfig } from '../load.ts'
import { addPlugin, registryPath, removePlugin } from '../registry.ts'
import type { Tmux } from '../tmux.ts'
import { bind } from '../workspace/look.ts'
import type { Handler } from './command.ts'

/** Binds again on a server the workspace is bound on, so a plugin's keys come and go; else nothing. */
function rebind(t: Tmux): void {
  let cli = ''
  try {
    cli = t(['show-options', '-g', '-v', '-q', '@ws-cli']).trim()
  } catch {
    return
  }
  if (cli === '') return
  const { config, path } = loadConfig()
  bind(t, config, CLI, path)
}

/** `plugin add <folder>`, `plugin remove <name>`, `plugin list`. */
export const plugin: Handler = (a, { t }) => {
  const [verb, arg] = a.rest
  const blocks = (n: number, names: string[]) => `${n === 1 ? 'block' : 'blocks'} ${names.join(', ')}`
  if (verb === 'add') {
    if (arg === undefined) throw new WorkspaceError('plugin add needs the plugin\'s folder')
    const { plugin, was, isSame } = addPlugin(registryPath(), arg)
    const v = plugin.version === undefined ? '' : ` ${plugin.version}`
    if (isSame) return `plugin "${plugin.name}"${v} is added already`
    rebind(t)
    const names = plugin.blocks.map(b => String(b.name))
    if (was !== undefined) return `replaced plugin "${plugin.name}" ${was} with${v || ' the one in ' + plugin.root}: ${blocks(names.length, names)}`
    return `added plugin "${plugin.name}"${v}: ${blocks(names.length, names)}`
  }
  if (verb === 'remove') {
    if (arg === undefined) throw new WorkspaceError('plugin remove needs the plugin\'s name')
    if (!removePlugin(registryPath(), arg)) return `no plugin "${arg}" in the registry`
    rebind(t)
    return `removed plugin "${arg}"`
  }
  if (verb === 'list') {
    const { plugins, warnings } = loadConfig()
    const rows = plugins.map(f => {
      const on = [...new Set(f.plugin.hooks.flatMap(h => h.on))]
      return `${f.plugin.name.padEnd(14)} ${(f.plugin.version ?? '').padEnd(10)} ${f.source.padEnd(9)} ${f.plugin.root}${on.length === 0 ? '' : `  hooks: ${on.join(', ')}`}`
    })
    const out = rows.length === 0 ? ['no plugins'] : rows
    return (warnings.length === 0 ? out : [...out, 'left out:', ...warnings.map(w => `  ${w}`)]).join('\n')
  }
  throw new WorkspaceError(`plugin takes add, remove or list, not "${verb ?? ''}"`)
}
