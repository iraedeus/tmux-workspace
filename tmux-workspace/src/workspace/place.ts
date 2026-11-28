// Placing blocks: show and hide them where the config says, in strips
// beside the agent or floating, float and dock them, move and resize them,
// float the strips in a narrow window, and show the blocks of an event.

import { ANCHORS, canonicalEvent } from '../config.ts'
import type { Anchor, Block, Size } from '../config.ts'
import { WorkspaceError } from '../kit.ts'
import { withServerLock } from '../lock.ts'
import { ANCHOR, BLOCK, blockNamed, expand, keepVars, NARROWED, paneById, panes, settingsFor, shownPane, storedVars, STRIP, windowSize } from './panes.ts'
import type { Box, Context, Pane } from './panes.ts'

export function cells(size: Size, total: number): number {
  return size.isPercent ? Math.round((total * size.value) / 100) : size.value
}

/** A floating pane's box, borders included, at its anchor within the window. */
export function floatBox(
  block: Pick<Block, 'width' | 'height' | 'anchor' | 'marginX' | 'marginY'>,
  winW: number,
  winH: number,
  anchor: Anchor = block.anchor,
): Box {
  const w = Math.max(10, Math.min(winW, cells(block.width, winW)))
  const h = Math.max(4, Math.min(winH, cells(block.height, winH)))
  const x = anchor === 'centre' ? Math.floor((winW - w) / 2) : anchor.endsWith('right') ? winW - w - block.marginX : block.marginX
  const y = anchor === 'centre' ? Math.floor((winH - h) / 2) : anchor.startsWith('bottom') ? winH - h - block.marginY : block.marginY
  return { x: Math.max(0, x), y: Math.max(0, y), w, h }
}

/** The anchor after `anchor` as `m` walks them. */
export function nextAnchor(anchor: string): Anchor {
  const at = ANCHORS.indexOf(anchor as Anchor)
  return ANCHORS[(at + 1) % ANCHORS.length] ?? 'top-right'
}

/** Where `show` puts a block instead of where the config does. */
export type Placement = { box: Box } | { cells: number } | { place: Block['place'] }

function splitArgs(place: Block['place']): string[] {
  return [place === 'left' || place === 'right' ? '-h' : '-v', ...(place === 'left' || place === 'top' ? ['-b'] : [])]
}

/** A block's command with its values filled in, quoted for the shell. */
function commandLine(
  ctx: Context,
  block: Block,
  command: string,
  origin: 'key' | 'event',
  vars: Readonly<Record<string, string>>,
): { cmd: string; cwd: string } {
  const cwd = ctx.t(['display-message', '-p', '-t', ctx.main, '#{pane_current_path}']).trim()
  const cmd = expand(command, {
    ...storedVars(ctx),
    ...vars,
    cwd,
    main: ctx.main,
    origin,
    name: block.name,
    root: block.root ?? '',
  })
  return { cmd, cwd }
}

function isSplit(place: Block['place']): boolean {
  return place !== 'float' && place !== 'modal'
}

/**
 * Where a tiled block goes: a new strip beside the agent, or into the strip
 * the other blocks of its place share, in the order of the config.
 */
function stripSlot(ctx: Context, block: Block, place: Block['place'], cells?: number): { target: string; args: string[] } {
  const order = (name: string) => ctx.config.blocks.findIndex(b => b.name === name)
  const isColumn = place === 'left' || place === 'right'
  const members = panes(ctx.t, ctx.main)
    .filter(p => !p.isFloating && p.strip === place && p.block !== block.name)
    .sort((a, b) => (isColumn ? a.top - b.top : a.left - b.left))
  if (members.length === 0) {
    const size = cells !== undefined ? String(cells) : sizeArg(block.size)
    return { target: ctx.main, args: [...splitArgs(place), '-l', size] }
  }
  const next = members.find(m => order(m.block) > order(block.name))
  const target = next ?? members[members.length - 1]
  return {
    target: target?.id ?? ctx.main,
    args: [isColumn ? '-v' : '-h', ...(next !== undefined ? ['-b'] : []), '-l', sizeArg(block.share)],
  }
}

/**
 * Sizes the blocks of a strip by their shares, normalised: shares of 60% and
 * 40% split it 3:2, and so do 30% and 20%.
 */
export function shareOut(sizes: readonly number[], shares: readonly number[]): number[] {
  const total = sizes.reduce((a, b) => a + b, 0)
  const sum = shares.reduce((a, b) => a + b, 0) || 1
  const out = shares.map(w => Math.max(1, Math.round((total * w) / sum)))
  out[out.length - 1] = Math.max(1, total - out.slice(0, -1).reduce((a, b) => a + b, 0))
  return out
}

function balanceStrip(ctx: Context, place: Block['place']): void {
  const isColumn = place === 'left' || place === 'right'
  const members = panes(ctx.t, ctx.main)
    .filter(p => !p.isFloating && p.strip === place)
    .sort((a, b) => (isColumn ? a.top - b.top : a.left - b.left))
  if (members.length < 2) return
  const sizes = members.map(m => (isColumn ? m.height : m.width))
  const shares = members.map(m => {
    const share = settingsFor(ctx, m).share
    return share.isPercent ? share.value : (100 * share.value) / Math.max(1, sizes.reduce((a, b) => a + b, 0))
  })
  const target = shareOut(sizes, shares)
  members.slice(0, -1).forEach((m, i) => {
    ctx.t(['resize-pane', '-t', m.id, isColumn ? '-y' : '-x', String(target[i])])
  })
}

/** Shows a block where the config (or `at`) says; answers its pane and whether it is new. */
export function show(
  ctx: Context,
  name: string,
  origin: 'key' | 'event' = 'key',
  vars: Readonly<Record<string, string>> = {},
  at?: Placement,
): { id: string; isNew: boolean } {
  const block = blockNamed(ctx, name)
  const existing = shownPane(ctx, name)
  if (existing !== undefined) return { id: existing.id, isNew: false }
  keepVars(ctx, vars)
  const place = at !== undefined && 'place' in at ? at.place : block.place
  const floats = (at !== undefined && 'box' in at) || !isSplit(place)
  const { cmd, cwd } = commandLine(ctx, block, floats ? (block.floatCmd ?? block.cmd) : block.cmd, origin, vars)
  const head = ['-P', '-F', '#{pane_id}', '-c', cwd, '-T', block.title]
  let args: string[]
  if (at !== undefined && 'box' in at) {
    args = ['new-pane', '-d', ...head, '-t', ctx.main, ...boxArgs(at.box), '-B', ctx.config.look.border, cmd]
  } else if (!isSplit(place)) {
    const [winW, winH] = windowSize(ctx)
    const anchor = place === 'modal' ? 'centre' : block.anchor
    const box = floatBox(block, winW, winH, anchor)
    const modal = place === 'modal' ? ['-O', '-D', '-C'] : ['-d']
    args = ['new-pane', ...modal, ...head, '-t', ctx.main, ...boxArgs(box), '-B', ctx.config.look.border, cmd]
  } else {
    const slot = stripSlot(ctx, block, place, at !== undefined && 'cells' in at ? at.cells : undefined)
    args = ['split-window', '-d', ...head, '-t', slot.target, ...slot.args, cmd]
  }
  const id = ctx.t(args).trim()
  ctx.t(['set-option', '-p', '-t', id, BLOCK, name])
  if (!floats) {
    ctx.t(['set-option', '-p', '-t', id, STRIP, place])
    balanceStrip(ctx, place)
    // A narrow window has no strips: the block floats as the resize hook
    // would float it, and one at a time with the hook's own adapt.
    if (isNarrow(ctx)) withServerLock(ctx.t, `adapt-${ctx.main}`, () => adapt(ctx))
  }
  return { id, isNew: true }
}

function sizeArg(size: Size): string {
  return size.isPercent ? `${size.value}%` : String(size.value)
}

function boxArgs(box: Box): string[] {
  return ['-x', String(box.w), '-y', String(box.h), '-X', String(box.x), '-Y', String(box.y)]
}

export function hide(ctx: Context, name: string): boolean {
  blockNamed(ctx, name)
  const pane = shownPane(ctx, name)
  if (pane === undefined) return false
  ctx.t(['kill-pane', '-t', pane.id])
  return true
}

export function hideAll(ctx: Context): string[] {
  const shown = panes(ctx.t, ctx.main).filter(p => p.block !== '')
  for (const p of shown) ctx.t(['kill-pane', '-t', p.id])
  return shown.map(p => p.block)
}

export function toggle(ctx: Context, name: string): 'shown' | 'hidden' {
  if (hide(ctx, name)) return 'hidden'
  show(ctx, name)
  return 'shown'
}

/** Restarts a block's pane with another command: its floating or its docked view. */
function respawn(ctx: Context, pane: Pane, block: Block, command: string): void {
  const { cmd, cwd } = commandLine(ctx, block, command, 'key', {})
  ctx.t(['respawn-pane', '-k', '-t', pane.id, '-c', cwd, cmd])
  ctx.t(['select-pane', '-t', pane.id, '-T', block.title])
}

/**
 * Floats a tiled pane, or docks a floating one where its block belongs: into
 * the strip of its place. A block with a floating view switches to it.
 */
export function toggleFloat(ctx: Context, id: string, at?: Anchor): 'floating' | 'docked' {
  const pane = paneById(ctx, id)
  if (pane.isMain) throw new WorkspaceError("The agent's pane stays in the layout")
  const s = settingsFor(ctx, pane)
  if (!pane.isFloating) {
    const [winW, winH] = windowSize(ctx)
    const anchor = at ?? (isSplit(s.place) ? 'top-right' : s.anchor)
    const box = floatBox(s, winW, winH, anchor)
    ctx.t(['break-pane', '-d', '-W', '-s', pane.id, ...boxArgs(box)])
    ctx.t(['set-option', '-p', '-t', pane.id, ANCHOR, anchor])
    ctx.t(['set-option', '-p', '-u', '-t', pane.id, STRIP])
    if (s.floatCmd !== undefined && pane.block !== '') respawn(ctx, pane, s, s.floatCmd)
    return 'floating'
  }
  // join-pane alone puts it back at the bottom: say where it belongs.
  const place = isSplit(s.place) ? s.place : 'right'
  const slot = stripSlot(ctx, isSplit(s.place) ? s : { ...s, size: { value: 35, isPercent: true } }, place)
  ctx.t(['join-pane', '-d', '-s', pane.id, '-t', slot.target, ...slot.args])
  ctx.t(['set-option', '-p', '-t', pane.id, STRIP, place])
  balanceStrip(ctx, place)
  if (s.floatCmd !== undefined && pane.block !== '') respawn(ctx, pane, s, s.cmd)
  return 'docked'
}

/** Whether the window is below `[workspace].narrow` columns, where strips float. */
function isNarrow(ctx: Context): boolean {
  const narrow = ctx.config.look.narrow
  return narrow > 0 && windowSize(ctx)[0] < narrow
}

/** The corners narrow-window floats go to, one block each. */
const NARROW_CORNERS: Anchor[] = ['top-right', 'bottom-right', 'top-left', 'bottom-left']

/**
 * Below `narrow` columns the tiled blocks float (a strip would squeeze the
 * agent), one per corner; once the window is wide again they dock back.
 */
export function adapt(ctx: Context): string {
  const all = panes(ctx.t, ctx.main)
  if (isNarrow(ctx)) {
    const tiled = all.filter(p => p.block !== '' && !p.isFloating)
    // After the ones floated already: a block shown in a narrow window takes the next corner.
    const taken = all.filter(p => p.isFloating && p.isNarrowed).length
    tiled.forEach((p, i) => {
      // The resize hook's adapt may have floated it a moment ago.
      if (paneById(ctx, p.id).isFloating) return
      toggleFloat(ctx, p.id, NARROW_CORNERS[(taken + i) % NARROW_CORNERS.length])
      ctx.t(['set-option', '-p', '-t', p.id, NARROWED, '1'])
    })
    return tiled.length === 0 ? '' : `floated ${tiled.map(p => p.block).join(', ')}`
  }
  const narrowed = all.filter(p => p.isFloating && p.isNarrowed)
  for (const p of narrowed) {
    toggleFloat(ctx, p.id)
    ctx.t(['set-option', '-p', '-u', '-t', p.id, NARROWED])
  }
  return narrowed.length === 0 ? '' : `docked ${narrowed.map(p => p.block).join(', ')}`
}

/** Hides a block's pane, or closes another pane; never the agent's. */
export function close(ctx: Context, id: string): string {
  const pane = paneById(ctx, id)
  if (pane.isMain) throw new WorkspaceError("The agent's pane stays: close a block instead")
  ctx.t(['kill-pane', '-t', pane.id])
  return pane.block === '' ? 'closed' : 'hidden'
}

/** Moves a floating pane to the next corner, or swaps a tiled one with the next pane. */
export function move(ctx: Context, id: string): string {
  const pane = paneById(ctx, id)
  if (!pane.isFloating) {
    if (pane.isMain) throw new WorkspaceError("The agent's pane stays where it is: move a block instead")
    ctx.t(['swap-pane', '-d', '-D', '-t', pane.id])
    return 'swapped'
  }
  const s = settingsFor(ctx, pane)
  const now = ctx.t(['show-options', '-p', '-v', '-q', '-t', pane.id, ANCHOR]).trim() || s.anchor
  const anchor = nextAnchor(now)
  const [winW, winH] = windowSize(ctx)
  // Keep its size: the box is the pane plus its borders.
  const sized = { ...s, width: { value: pane.width + 2, isPercent: false }, height: { value: pane.height + 2, isPercent: false } }
  const box = floatBox(sized, winW, winH, anchor)
  ctx.t(['move-pane', '-t', pane.id, '-X', String(box.x), '-Y', String(box.y)])
  ctx.t(['set-option', '-p', '-t', pane.id, ANCHOR, anchor])
  return anchor
}

/**
 * The size one + or - step gives a pane, as resize-pane takes it: a tiled pane
 * along its strip (5 columns or 2 rows), a floating one both ways (8 by 3),
 * never smaller than 10 by 4 or bigger than the window.
 */
export function resizeTo(
  pane: Pick<Pane, 'width' | 'height' | 'isFloating' | 'strip'>,
  dir: '+' | '-',
  winW: number,
  winH: number,
): { x?: number; y?: number } {
  const sign = dir === '+' ? 1 : -1
  const clampX = (v: number) => Math.max(10, Math.min(winW - 2, v))
  const clampY = (v: number) => Math.max(4, Math.min(winH - 2, v))
  if (pane.isFloating) return { x: clampX(pane.width + 8 * sign), y: clampY(pane.height + 3 * sign) }
  if (pane.strip === 'top' || pane.strip === 'bottom') return { y: clampY(pane.height + 2 * sign) }
  return { x: clampX(pane.width + 5 * sign) }
}

export function resize(ctx: Context, id: string, dir: string): string {
  if (dir !== '+' && dir !== '-') throw new WorkspaceError(`resize takes + or -, not "${dir}"`)
  const pane = paneById(ctx, id)
  if (pane.isMain) throw new WorkspaceError("The agent's pane takes what the blocks leave: resize a block")
  const [winW, winH] = windowSize(ctx)
  const to = resizeTo(pane, dir, winW, winH)
  // A floating pane's size counts its borders.
  const frame = pane.isFloating ? 2 : 0
  ctx.t([
    'resize-pane',
    '-t',
    pane.id,
    ...(to.x === undefined ? [] : ['-x', String(to.x + frame)]),
    ...(to.y === undefined ? [] : ['-y', String(to.y + frame)]),
  ])
  return dir === '+' ? 'bigger' : 'smaller'
}

/** Shows the blocks that show on `event` (an old name or the full one) and are not up yet. */
export function onEvent(ctx: Context, name: string, vars: Readonly<Record<string, string>>): string[] {
  keepVars(ctx, vars)
  const event = canonicalEvent(name)
  const shown: string[] = []
  for (const b of ctx.config.blocks) {
    const at = b.eventPlace === undefined ? undefined : { place: b.eventPlace }
    if (b.show.includes(event) && show(ctx, b.name, 'event', vars, at).isNew) shown.push(b.name)
  }
  return shown
}
