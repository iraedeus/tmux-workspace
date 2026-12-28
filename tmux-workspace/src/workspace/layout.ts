// Layouts: which blocks are shown and where, snapshot and restored, where a
// project's is remembered, and the config's layouts applied.

import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

import { stateDir, WorkspaceError } from '../kit.ts'
import type { Tmux } from '../tmux.ts'
import { ATTACHED, panes, settingsFor, SIZE } from './panes.ts'
import type { Box, Context } from './panes.ts'
import { anchorOf, hideAll, show } from './place.ts'
import type { Placement } from './place.ts'

/** The name a project's remembered layout is kept under: its path, flattened. */
export function projectKey(path: string): string {
  return path.replace(/^\/+/, '').replaceAll('/', '~').replace(/[^A-Za-z0-9._~-]/g, '_')
}

/** Where a project's layout is remembered: by its git root, else its folder. */
export function projectFile(t: Tmux, main: string): string {
  const cwd = t(['display-message', '-p', '-t', main, '#{pane_current_path}']).trim()
  let root = cwd
  try {
    root = execFileSync('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || cwd
  } catch {
    // Not a repository: the folder is the project.
  }
  return join(stateDir(), 'projects', `${projectKey(root)}.json`)
}

/** Shows a layout's blocks at their places and hides the others; answers them. */
export function applyLayout(ctx: Context, name: string): string[] {
  const layout = ctx.config.layouts.find(l => l.name === name)
  if (layout === undefined) throw new WorkspaceError(`no layout "${name}"`)
  hideAll(ctx)
  for (const b of layout.blocks) show(ctx, b)
  return layout.blocks
}

export type SavedBlock = { block: string; isFloating: boolean; box?: Box; cells?: number }

/** Which blocks are shown and where. */
export function snapshot(ctx: Context): SavedBlock[] {
  return panes(ctx.t, ctx.main)
    .filter(p => p.block !== '')
    .map(p => {
      // Floated only because the window is narrow: it belongs to its strip.
      if (p.isFloating && p.isNarrowed) return { block: p.block, isFloating: false }
      if (p.isFloating) {
        return { block: p.block, isFloating: true, box: { x: p.left - 1, y: p.top - 1, w: p.width + 2, h: p.height + 2 } }
      }
      const place = p.strip || settingsFor(ctx, p).place
      return { block: p.block, isFloating: false, cells: place === 'left' || place === 'right' ? p.width : p.height }
    })
}

/**
 * What of the layout is the person's: which blocks are shown, and of a
 * floating one its corner and the size + and - left it. Nothing in it follows
 * the window's size: a strip's cells and a float's box do, and a block floated
 * because the window is narrow counts as docked.
 */
export function shape(ctx: Context): string[] {
  return panes(ctx.t, ctx.main)
    .filter(p => p.block !== '')
    .map(p => {
      if (!p.isFloating || p.isNarrowed) return `${p.block} docked`
      const size = ctx.t(['show-options', '-p', '-v', '-q', '-t', p.id, SIZE]).trim()
      return `${p.block} floating ${anchorOf(ctx, p, settingsFor(ctx, p))} ${size}`.trim()
    })
    .sort()
}

/**
 * Keeps the layout's shape on the agent's pane: detach remembers the layout
 * only if it is another by then. attach keeps it as it leaves the layout, save
 * as it makes the layout the project's.
 */
export function keepShape(ctx: Context): void {
  ctx.t(['set-option', '-p', '-t', ctx.main, ATTACHED, JSON.stringify(shape(ctx))])
}

/** Hides every block, then shows the saved ones where they were. */
export function restore(ctx: Context, saved: readonly SavedBlock[]): string[] {
  hideAll(ctx)
  const shown: string[] = []
  for (const s of saved) {
    if (!ctx.config.blocks.some(b => b.name === s.block)) continue
    const at: Placement | undefined = s.box !== undefined ? { box: s.box } : s.cells !== undefined ? { cells: s.cells } : undefined
    show(ctx, s.block, 'key', {}, at)
    shown.push(s.block)
  }
  return shown
}
