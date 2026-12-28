// `layout`, `layouts`, `save`, `restore`: the config's layouts, and the ones
// saved by name in the state folder (`save` keeps it as the project's too).

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import type { Parsed } from '../args.ts'
import { stateDir, WorkspaceError } from '../kit.ts'
import type { Tmux } from '../tmux.ts'
import { applyLayout, keepShape, projectFile, restore as restoreSaved, snapshot } from '../workspace/layout.ts'
import type { SavedBlock } from '../workspace/layout.ts'
import { isMarkedMain } from '../workspace/panes.ts'
import { here } from './command.ts'
import type { Handler } from './command.ts'

/** The layouts saved with `save`, by name. */
export function savedLayouts(): string[] {
  try {
    return readdirSync(join(stateDir(), 'layouts'))
      .filter(f => f.endsWith('.json'))
      .map(f => f.slice(0, -'.json'.length))
      .sort()
  } catch {
    return []
  }
}

function layoutFile(name: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(name)) throw new WorkspaceError(`a layout name takes letters, digits, - and _: "${name}"`)
  return join(stateDir(), 'layouts', `${name}.json`)
}

/** `restore [name]`: the blocks saved under that name, where they were. */
function restoreNamed(a: Parsed, t: Tmux): string {
  const { ctx } = here(a, t)
  const file = layoutFile(a.rest[0] ?? 'default')
  if (!existsSync(file)) throw new WorkspaceError(`no saved layout "${a.rest[0] ?? 'default'}": save one first`)
  const shown = restoreSaved(ctx, JSON.parse(readFileSync(file, 'utf8')) as SavedBlock[])
  return `restored ${shown.join(', ') || 'no blocks'}`
}

export const layout: Handler = (a, { t }) => {
  const { ctx, config } = here(a, t)
  const name = a.rest[0]
  if (name === undefined) throw new WorkspaceError('layout needs a name')
  if (config.layouts.some(l => l.name === name)) return `layout ${name}: ${applyLayout(ctx, name).join(', ') || 'no blocks'}`
  if (savedLayouts().includes(name)) return restoreNamed({ ...a, command: 'restore', main: ctx.main }, t)
  throw new WorkspaceError(`no layout "${name}" (layouts: ${[...config.layouts.map(l => l.name), ...savedLayouts()].join(', ')})`)
}

export const layouts: Handler = (a, { t }) => {
  const { config } = here(a, t)
  return [
    ...config.layouts.map(l => `${l.key} ${l.name.padEnd(12)} ${l.blocks.join(', ') || '(no blocks)'}`),
    ...savedLayouts().map(n => `  ${n.padEnd(12)} (saved)`),
  ].join('\n')
}

function writeLayout(file: string, saved: readonly SavedBlock[]): void {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify(saved, null, 2)}\n`)
}

/**
 * `save [name]`: the blocks shown and where, under that name for the menu
 * and `restore`; with `[workspace].remember` also as the project's layout,
 * the one its next session opens with.
 */
export const save: Handler = (a, { t }) => {
  const { ctx, config } = here(a, t)
  const name = a.rest[0] ?? 'default'
  const saved = snapshot(ctx)
  writeLayout(layoutFile(name), saved)
  if (config.look.remember) {
    writeLayout(projectFile(t, ctx.main), saved)
    // The project's layout is this one now: the session's end remembers
    // another only if the person changes it after the save.
    if (isMarkedMain(t, ctx.main)) keepShape(ctx)
  }
  const where = config.look.remember ? `${name}, and for this project` : name
  return `saved ${saved.map(s => s.block).join(', ') || 'no blocks'} (${where})`
}

export const restore: Handler = (a, { t }) => restoreNamed(a, t)
