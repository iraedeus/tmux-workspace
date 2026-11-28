// What tmux-workspace does in tmux: find the blocks of a window, show and hide
// them where the config says, float and dock them, move them, save and
// restore which are where, and set up the menu and the look. Every tmux call
// goes through `Tmux`, so the tests can stand in for it.

import { ANCHORS, canonicalEvent } from './config.ts'
import type { Anchor, Block, Config, Size } from './config.ts'
import { menuSize } from './menuView.ts'
import type { MenuItem } from './menuView.ts'

/** Runs one tmux command; answers its output, throws when tmux refuses. */
export type Tmux = (args: string[], input?: string) => string

export type Pane = {
  id: string
  /** The block it shows, or '' for any other pane. */
  block: string
  /** The strip a tiled block sits in (`right`, …), or ''. */
  strip: string
  /** Floated because the window got narrow. */
  isNarrowed: boolean
  isMain: boolean
  isFloating: boolean
  isActive: boolean
  left: number
  top: number
  width: number
  height: number
}

export type Box = { x: number; y: number; w: number; h: number }

export class WorkspaceError extends Error {}

/** Pane options the workspace keeps its marks in. */
const BLOCK = '@ws-block'
const MAIN = '@ws-main'
const ANCHOR = '@ws-anchor'
const STRIP = '@ws-strip'
/** Marks a block floated because the window got narrow, to dock it back. */
const NARROWED = '@ws-narrowed'
const VAR = '@ws-var-'

const FORMAT = [
  '#{pane_id}',
  `#{${BLOCK}}`,
  `#{${MAIN}}`,
  `#{${STRIP}}`,
  `#{${NARROWED}}`,
  '#{pane_floating_flag}',
  '#{pane_active}',
  '#{pane_left}',
  '#{pane_top}',
  '#{pane_width}',
  '#{pane_height}',
].join('\t')

/** The panes of the window `target` is in. */
export function panes(t: Tmux, target: string): Pane[] {
  return t(['list-panes', '-t', target, '-F', FORMAT])
    .split('\n')
    .filter(l => l.trim() !== '')
    .map(l => {
      const [id = '', block = '', main = '', strip = '', narrowed = '', floating = '', active = '', left, top, width, height] = l.split('\t')
      return {
        id,
        block,
        strip,
        isNarrowed: narrowed === '1',
        isMain: main === '1',
        isFloating: floating === '1',
        isActive: active === '1',
        left: Number(left),
        top: Number(top),
        width: Number(width),
        height: Number(height),
      }
    })
}

/**
 * The agent's pane: the one given, else the one marked in the window of
 * `near` (the pane a click or key came from) or of the current pane, else that pane.
 */
export function mainPane(t: Tmux, given?: string, near?: string): string {
  if (given !== undefined && given !== '') return given
  const current = near ?? t(['display-message', '-p', '#{pane_id}']).trim()
  return panes(t, current).find(p => p.isMain)?.id ?? current
}

/** Marks `pane` as the one blocks are placed around. */
export function markMain(t: Tmux, pane: string): void {
  for (const p of panes(t, pane)) if (p.isMain && p.id !== pane) t(['set-option', '-p', '-u', '-t', p.id, MAIN])
  t(['set-option', '-p', '-t', pane, MAIN, '1'])
}

/** Whether `pane` is marked as the agent's: attached and not detached since. */
export function isMarkedMain(t: Tmux, pane: string): boolean {
  return t(['show-options', '-p', '-qv', '-t', pane, MAIN]).trim() === '1'
}

/** Takes the mark off `pane`: what detach leaves. */
export function unmarkMain(t: Tmux, pane: string): void {
  t(['set-option', '-p', '-u', '-t', pane, MAIN])
}

export function shellQuote(s: string): string {
  return /^[A-Za-z0-9_./%:=@+-]+$/.test(s) ? s : `'${s.replaceAll("'", `'\\''`)}'`
}

/** `{name}` in a block's command, each value shell-quoted; an unknown name is empty. */
export function expand(cmd: string, vars: Readonly<Record<string, string>>): string {
  return cmd.replace(/\{([A-Za-z0-9_]+)\}/g, (_, name: string) => shellQuote(vars[name] ?? ''))
}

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

export type Context = {
  t: Tmux
  config: Config
  main: string
}

function blockNamed(ctx: Context, name: string): Block {
  const block = ctx.config.blocks.find(b => b.name === name)
  if (block === undefined) {
    const have = ctx.config.blocks.map(b => b.name)
    const hint = have.length === 0 ? 'no blocks: add a plugin with `tmux-workspace plugin add <folder>`' : `blocks: ${have.join(', ')}`
    throw new WorkspaceError(`no block "${name}" in the config (${hint})`)
  }
  return block
}

function windowSize(ctx: Context): [number, number] {
  const [w = '0', h = '0'] = ctx.t(['display-message', '-p', '-t', ctx.main, '#{window_width} #{window_height}']).trim().split(' ')
  return [Number(w), Number(h)]
}

/** Values mods handed over (`--set state=...`), kept on the main pane. */
function storedVars(ctx: Context): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of ctx.t(['show-options', '-p', '-t', ctx.main]).split('\n')) {
    const m = /^@ws-var-([A-Za-z0-9_]+) (.*)$/.exec(line)
    if (m?.[1] !== undefined) out[m[1]] = unquote(m[2] ?? '')
  }
  return out
}

function unquote(v: string): string {
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) return v.slice(1, -1).replace(/\\(.)/g, '$1')
  return v
}

export function keepVars(ctx: Context, vars: Readonly<Record<string, string>>): void {
  for (const [k, v] of Object.entries(vars)) ctx.t(['set-option', '-p', '-t', ctx.main, `${VAR}${k}`, v])
}

export function shownPane(ctx: Context, name: string): Pane | undefined {
  return panes(ctx.t, ctx.main).find(p => p.block === name)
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

/** The block's settings for a pane, or the defaults for a pane that is no block. */
function settingsFor(ctx: Context, pane: Pane): Block {
  return (
    ctx.config.blocks.find(b => b.name === pane.block) ?? {
      name: pane.block,
      cmd: '',
      title: '',
      show: [],
      share: { value: 50, isPercent: true },
      width: { value: 50, isPercent: true },
      height: { value: 40, isPercent: true },
      anchor: 'top-right',
      marginX: 1,
      marginY: 1,
      place: 'right',
      size: { value: 35, isPercent: true },
    }
  )
}

function paneById(ctx: Context, id: string): Pane {
  const pane = panes(ctx.t, ctx.main).find(p => p.id === id)
  if (pane === undefined) throw new WorkspaceError(`no pane ${id} in the agent's window`)
  return pane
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

/** The corners narrow-window floats go to, one block each. */
const NARROW_CORNERS: Anchor[] = ['top-right', 'bottom-right', 'top-left', 'bottom-left']

/**
 * Below `narrow` columns the tiled blocks float (a strip would squeeze the
 * agent), one per corner; once the window is wide again they dock back.
 */
export function adapt(ctx: Context): string {
  const narrow = ctx.config.look.narrow
  const [width] = windowSize(ctx)
  const all = panes(ctx.t, ctx.main)
  if (narrow > 0 && width < narrow) {
    const tiled = all.filter(p => p.block !== '' && !p.isFloating)
    tiled.forEach((p, i) => {
      toggleFloat(ctx, p.id, NARROW_CORNERS[i % NARROW_CORNERS.length])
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

/** The name a project's remembered layout is kept under: its path, flattened. */
export function projectKey(path: string): string {
  return path.replace(/^\/+/, '').replaceAll('/', '~').replace(/[^A-Za-z0-9._~-]/g, '_')
}

/** Hides a block's pane, or closes another pane; never the agent's. */
export function close(ctx: Context, id: string): string {
  const pane = paneById(ctx, id)
  if (pane.isMain) throw new WorkspaceError("The agent's pane stays: close a block instead")
  ctx.t(['kill-pane', '-t', pane.id])
  return pane.block === '' ? 'closed' : 'hidden'
}

/** Shows a layout's blocks at their places and hides the others; answers them. */
export function applyLayout(ctx: Context, name: string): string[] {
  const layout = ctx.config.layouts.find(l => l.name === name)
  if (layout === undefined) throw new WorkspaceError(`no layout "${name}"`)
  hideAll(ctx)
  for (const b of layout.blocks) show(ctx, b)
  return layout.blocks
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

export type SavedBlock = { block: string; isFloating: boolean; box?: Box; cells?: number }

/** Which blocks are shown and where. */
export function snapshot(ctx: Context): SavedBlock[] {
  return panes(ctx.t, ctx.main)
    .filter(p => p.block !== '')
    .map(p => {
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

/** A tmux double-quoted string: `$`, `~`, `"` and `\` escaped. */
export function tmuxQuote(s: string): string {
  return `"${s.replace(/[\\"$~]/g, c => `\\${c}`)}"`
}

export type MenuView = {
  config: Config
  cli: string
  /** The blocks shown in the window. */
  shown: ReadonlySet<string>
  /** The pane the menu is for: where the key was pressed or the right click landed. */
  pane: Pick<Pane, 'id' | 'isMain' | 'isFloating' | 'block'>
  /** Layouts saved with `save`, by name. */
  saved: readonly string[]
  client: string
  /** `centre` for the key, `pane` for a click: at the pane's top left. */
  at: 'centre' | 'pane'
}

/**
 * The menu, built each time it opens: the blocks (● shown), what to do with
 * this pane, the layouts on 1 to 9, and saving one. Each item's command is a
 * tmux command, run once the menu has closed, outside any client: the ones
 * that need a client name it.
 */
export function menuItems(view: MenuView): MenuItem[] {
  const { config, cli, pane } = view
  // Quiet: tmux shows what run-shell prints in the pane; the answer goes to the status line.
  const shell = (args: string) => `${shellQuote(cli)} --quiet ${args}`
  const run = (args: string) => `run-shell -b ${tmuxQuote(shell(args))}`
  const item = (label: string, key: string, command: string): MenuItem => ({ label, key, command })
  const rule = item('', '', '')
  const items: MenuItem[] = []
  for (const b of config.blocks) {
    items.push(item(`${view.shown.has(b.name) ? '●' : '○'} ${b.title}`, b.key ?? '', run(`toggle ${shellQuote(b.name)}`)))
  }
  if (!pane.isMain) {
    items.push(rule)
    items.push(item(pane.isFloating ? 'dock' : 'float', 'x', run(`toggle-float --pane ${pane.id}`)))
    items.push(item('move', 'm', run(`move --pane ${pane.id}`)))
    items.push(item('bigger', '+', run(`resize + --pane ${pane.id}`)))
    items.push(item('smaller', '-', run(`resize - --pane ${pane.id}`)))
    items.push(item('close', 'c', run(`close --pane ${pane.id}`)))
  }
  const layouts = [
    ...config.layouts.map(l => ({ label: l.name, args: `layout ${shellQuote(l.name)}` })),
    ...view.saved
      .filter(n => !config.layouts.some(l => l.name === n))
      .map(n => ({ label: `${n} (saved)`, args: `restore ${shellQuote(n)}` })),
  ]
  if (layouts.length > 0) items.push(rule)
  layouts.forEach((l, i) => items.push(item(l.label, i < 9 ? String(i + 1) : '', run(l.args))))
  items.push(rule)
  const client = tmuxQuote(view.client)
  items.push(item('save layout…', 's', `command-prompt -t ${client} -p "save layout as:" -I default ${tmuxQuote(`run-shell -b ${tmuxQuote(shell('save %1'))}`)}`))
  items.push(item('keys…', '?', `display-popup -c ${client} -E -w 76 -h 26 -T " keys " ${tmuxQuote(`${shellQuote(cli)} keys --wait`)}`))
  if (config.look.alt) items.push(item('Alt+Shift+letter, Alt+1…9, Alt+`', '', ''))
  return items
}

/**
 * The popup the menu runs in, `ui` its command: in the middle, or from a
 * click at the pane's top left. Its size is the menu's, borders included.
 */
export function menuPopupArgs(view: MenuView, items: readonly MenuItem[], ui: string): string[] {
  const { columns, rows } = menuSize(items)
  const where = view.at === 'centre' ? ['-x', 'C', '-y', 'C'] : ['-x', '#{popup_pane_left}', '-y', '#{popup_pane_top}']
  const size = ['-w', String(columns + 2), '-h', String(rows + 2)]
  return ['display-popup', '-c', view.client, '-t', view.pane.id, '-b', view.config.look.menuBorder, '-T', ' workspace ', ...where, ...size, '-E', ui]
}

/**
 * A pane's title in its top border; with the mouse on, the title is a handle
 * (control range 5: drag it to move a floating pane) and buttons sit at the
 * right: float or dock, the menu, close. The agent's pane gets the menu alone.
 */
export function borderFormat(mouse: boolean): string {
  // What a plugin says on the agent's pane (@ws-badge): the other agents, say.
  const badge = '#{?#{&&:#{@ws-main},#{@ws-badge}},#{@ws-badge} ,}'
  if (!mouse) return ` #{pane_title} #[align=right]${badge}`
  const title = '#[range=control|5] #{pane_title} #[norange]'
  const float = '#[range=control|7][#{?pane_floating_flag,dock,float}]#[norange] '
  const menu = '#[range=control|6][≡]#[norange]'
  const closeButton = ' #[range=control|9][x]#[norange]'
  return `${title}#[align=right]${badge}#{?#{mouse},#{?#{@ws-main},,${float}}${menu}#{?#{@ws-main},,${closeButton}},}`
}

/** The hook that floats or docks the strips when the window's width changes. */
export function resizeHook(cli: string): [string, string] {
  return ['window-resized[73]', `run-shell -b ${tmuxQuote(`${shellQuote(cli)} --quiet adapt --pane #{pane_id}`)}`]
}

/** Every key the config gives, for the menu's `?`. */
export function keysText(config: Config): string {
  const { look } = config
  const row = (key: string, what: string) => `  ${key.padEnd(18)} ${what}`
  const lines = [`prefix ${look.key}`, row(`prefix ${look.key}`, 'the menu'), '', 'in the menu']
  for (const b of config.blocks) if (b.key !== undefined) lines.push(row(b.key, b.title))
  lines.push(row('x', 'float or dock the pane'), row('m', 'move: next corner, or swap'), row('+ -', 'bigger, smaller'), row('c', 'close the block'))
  for (const l of config.layouts) lines.push(row(l.key, l.name))
  lines.push(row('s', 'save the layout'), row('?', 'this list'))
  if (look.alt) {
    lines.push('', 'without the prefix')
    for (const b of config.blocks) if (b.key !== undefined) lines.push(row(`Alt+Shift+${b.key.toUpperCase()}`, b.title))
    for (const l of config.layouts) lines.push(row(`Alt+${l.key}`, l.name))
    lines.push(row('Alt+Shift+W', 'the menu'), row('Alt+Shift+X', 'float or dock the pane'), row('Alt+`', 'the agent and the last block'))
  }
  if (look.mouse) {
    lines.push('', 'mouse', row('title', 'click focuses, double click floats or docks, right click: menu'), row('drag the title', 'moves a floating pane'), row('drag a border', 'resizes'), row('[float] [≡] [x]', 'float or dock, the menu, close'))
  }
  lines.push('', 'resizing', row('prefix Ctrl+arrow', 'one cell'), row('prefix Alt+arrow', 'five cells'), row('prefix g, Alt+1…4', 'a floating pane to a quarter, 0 to all'))
  return lines.join('\n')
}

/** The global options the look sets, with their values. */
export function lookOptions(config: Config): [string, string][] {
  const { look } = config
  return [
    ...(look.titles
      ? ([
          ['pane-border-status', 'top'],
          ['pane-border-format', borderFormat(look.mouse)],
        ] as [string, string][])
      : []),
    ['pane-border-lines', look.border],
    ['pane-border-style', `fg=${look.inactive}`],
    ['pane-active-border-style', `fg=${look.active}`],
  ]
}

/** What `bind` binds: the menu key, and with the mouse on, the clicks. */
export function bindings(config: Config, cli: string): { table: string; key: string; command: string[] }[] {
  const shell = (args: string) => `${shellQuote(cli)} --quiet ${args}`
  // Already in the background: the menu command may wait for its popup.
  const menuAt = (at: string) => shell(`menu --pane #{pane_id} --client #{client_name}${at === 'pane' ? ' --at pane' : ''} --wait`)
  const out = [{ table: 'prefix', key: config.look.key, command: ['run-shell', '-b', menuAt('centre')] }]
  if (config.look.alt) {
    // Alt+Shift: Alt alone is the prompt's word movement (Alt+B, Alt+F).
    for (const b of config.blocks) {
      if (b.key !== undefined) out.push({ table: 'root', key: `M-${b.key.toUpperCase()}`, command: ['run-shell', '-b', shell(`toggle ${shellQuote(b.name)}`)] })
    }
    for (const l of config.layouts) out.push({ table: 'root', key: `M-${l.key}`, command: ['run-shell', '-b', shell(`layout ${shellQuote(l.name)}`)] })
    out.push(
      { table: 'root', key: 'M-W', command: ['run-shell', '-b', menuAt('centre')] },
      { table: 'root', key: 'M-X', command: ['run-shell', '-b', shell('toggle-float --pane #{pane_id}')] },
      // Back and forth between the agent and the block last used.
      { table: 'root', key: 'M-`', command: ['last-pane'] },
    )
  }
  if (config.look.mouse) {
    const onPane = (args: string) => ['run-shell', '-t', '=', '-b', args]
    // The menu opens in the middle, over the agent: over a block that redraws
    // all the time (a spinner, say) tmux would paint the block through it.
    out.push(
      { table: 'root', key: 'MouseDown3Border', command: onPane(menuAt('centre')) },
      { table: 'root', key: 'MouseDown1Control6', command: onPane(menuAt('centre')) },
      { table: 'root', key: 'DoubleClick1Border', command: onPane(shell('toggle-float --pane #{pane_id}')) },
      { table: 'root', key: 'MouseDown1Control7', command: onPane(shell('toggle-float --pane #{pane_id}')) },
      // The title (control range 5): a click focuses, a double click floats or
      // docks, a right click opens the menu, dragging moves a floating pane.
      // The rest of the border keeps tmux's own bindings: dragging it resizes.
      { table: 'root', key: 'MouseDown1Control5', command: ['select-pane', '-t', '='] },
      { table: 'root', key: 'DoubleClick1Control5', command: onPane(shell('toggle-float --pane #{pane_id}')) },
      { table: 'root', key: 'MouseDown3Control5', command: onPane(menuAt('centre')) },
      { table: 'root', key: 'MouseDrag1Control5', command: ['if-shell', '-F', '-t', '=', '#{pane_floating_flag}', 'move-pane -M', 'resize-pane -M'] },
    )
  }
  return out
}

const SAVED = '@ws-saved-'

function option(t: Tmux, name: string): string {
  return t(['show-options', '-g', '-v', '-q', name]).replace(/\n$/, '')
}

/** tmux 3.8 brought what blocks need: titled floating panes, break-pane -W. */
export function isSupported(version: string): boolean {
  const m = /(\d+)\.(\d+)/.exec(version)
  if (m === null) return false
  const major = Number(m[1])
  const minor = Number(m[2])
  return major > 3 || (major === 3 && minor >= 8)
}

/**
 * Sets the look and binds the menu key and the mouse. What it changes is kept
 * in `@ws-saved-*` and `@ws-before-N`, so `unbind` puts it back; binding again
 * undoes the last binding first.
 */
export function bind(t: Tmux, config: Config, cli: string, configPath: string): void {
  // An older server keeps git-map's own windows: nothing is bound.
  const version = t(['display-message', '-p', '#{version}']).trim()
  if (!isSupported(version)) {
    throw new WorkspaceError(`the tmux server is ${version}; the workspace needs 3.8 or newer (restart tmux after upgrading)`)
  }
  if (option(t, '@ws-cli') !== '') unbind(t)
  for (const [name, value] of lookOptions(config)) {
    t(['set-option', '-g', `${SAVED}${name}`, option(t, name)])
    t(['set-option', '-g', name, value])
  }
  bindings(config, cli).forEach((b, n) => {
    let before = ''
    try {
      before = t(['list-keys', '-T', b.table, b.key]).trim()
    } catch {
      // Not bound before.
    }
    t(['set-option', '-g', `@ws-bound-${n}`, `${b.table} ${b.key}`])
    t(['set-option', '-g', `@ws-before-${n}`, before])
    t(['bind-key', '-T', b.table, b.key, ...b.command])
  })
  const [hook, command] = resizeHook(cli)
  t(['set-hook', '-g', hook, command])
  t(['set-option', '-g', '@ws-cli', cli])
  t(['set-option', '-g', '@ws-config', configPath])
}

/** Undoes `bind`: the keys' old bindings and the options' old values come back. */
export function unbind(t: Tmux): boolean {
  if (option(t, '@ws-cli') === '') return false
  const names = t(['show-options', '-g'])
    .split('\n')
    .map(l => l.split(' ')[0] ?? '')
    .filter(n => n.startsWith(SAVED))
  for (const name of names) {
    t(['set-option', '-g', name.slice(SAVED.length), option(t, name)])
    t(['set-option', '-g', '-u', name])
  }
  for (let n = 0; ; n++) {
    const bound = option(t, `@ws-bound-${n}`)
    if (bound === '') break
    const [table = '', key = ''] = bound.split(' ')
    const before = option(t, `@ws-before-${n}`)
    t(['unbind-key', '-T', table, key])
    if (before !== '') t(['source-file', '-'], `${before}\n`)
    t(['set-option', '-g', '-u', `@ws-bound-${n}`])
    t(['set-option', '-g', '-u', `@ws-before-${n}`])
  }
  t(['set-hook', '-g', '-u', resizeHook('')[0]])
  for (const name of ['@ws-cli', '@ws-config']) t(['set-option', '-g', '-u', name])
  return true
}

/** The first client attached to the session `pane` is in, for the menu. */
export function clientOf(t: Tmux, pane: string): string {
  const session = t(['display-message', '-p', '-t', pane, '#{session_id}']).trim()
  return t(['list-clients', '-t', session, '-F', '#{client_name}']).split('\n')[0]?.trim() ?? ''
}
