// Layouts: which blocks are shown and where, snapshot and restored, and the
// config's layouts applied.

import { WorkspaceError } from '../kit.ts'
import { panes, settingsFor } from './panes.ts'
import type { Box, Context } from './panes.ts'
import { hideAll, show } from './place.ts'
import type { Placement } from './place.ts'

/** The name a project's remembered layout is kept under: its path, flattened. */
export function projectKey(path: string): string {
  return path.replace(/^\/+/, '').replaceAll('/', '~').replace(/[^A-Za-z0-9._~-]/g, '_')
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
