// What tmux-workspace does in tmux: find the blocks of a window, show and hide
// them where the config says, float and dock them, move them, save and
// restore which are where, and set up the menu and the look. Every tmux call
// goes through `Tmux`, so the tests can stand in for it.

import { ANCHORS } from './config.ts'
import type { Anchor, Block, Config, Size } from './config.ts'

/** Runs one tmux command; answers its output, throws when tmux refuses. */
export type Tmux = (args: string[], input?: string) => string

export type Pane = {
  id: string
  /** The block it shows, or '' for any other pane. */
  block: string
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
const VAR = '@ws-var-'

const FORMAT = [
  '#{pane_id}',
  `#{${BLOCK}}`,
  `#{${MAIN}}`,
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
      const [id = '', block = '', main = '', floating = '', active = '', left, top, width, height] = l.split('\t')
      return {
        id,
        block,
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

/** Claude Code's pane: the one given, else the one marked in the current window, else the current one. */
export function mainPane(t: Tmux, given?: string): string {
  if (given !== undefined && given !== '') return given
  const current = t(['display-message', '-p', '#{pane_id}']).trim()
  return panes(t, current).find(p => p.isMain)?.id ?? current
}

/** Marks `pane` as the one blocks are placed around. */
export function markMain(t: Tmux, pane: string): void {
  for (const p of panes(t, pane)) if (p.isMain && p.id !== pane) t(['set-option', '-p', '-u', '-t', p.id, MAIN])
  t(['set-option', '-p', '-t', pane, MAIN, '1'])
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
  /** The folder of the bundled blocks, for `{blocks}`. */
  blocksDir: string
}

function blockNamed(ctx: Context, name: string): Block {
  const block = ctx.config.blocks.find(b => b.name === name)
  if (block === undefined) {
    throw new WorkspaceError(`no block "${name}" in the config (blocks: ${ctx.config.blocks.map(b => b.name).join(', ')})`)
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

export type Placement = { box: Box } | { cells: number }

function splitArgs(place: Block['place']): string[] {
  return [place === 'left' || place === 'right' ? '-h' : '-v', ...(place === 'left' || place === 'top' ? ['-b'] : [])]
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
  const cwd = ctx.t(['display-message', '-p', '-t', ctx.main, '#{pane_current_path}']).trim()
  const cmd = expand(block.cmd, {
    ...storedVars(ctx),
    ...vars,
    cwd,
    main: ctx.main,
    origin,
    name,
    blocks: ctx.blocksDir,
  })
  const head = ['-P', '-F', '#{pane_id}', '-t', ctx.main, '-c', cwd, '-T', block.title]
  let args: string[]
  if (at !== undefined && 'box' in at) {
    args = ['new-pane', '-d', ...head, ...boxArgs(at.box), '-B', ctx.config.look.border, cmd]
  } else if (block.place === 'float' || block.place === 'modal') {
    const [winW, winH] = windowSize(ctx)
    const anchor = block.place === 'modal' ? 'centre' : block.anchor
    const box = floatBox(block, winW, winH, anchor)
    const modal = block.place === 'modal' ? ['-O', '-D', '-C'] : ['-d']
    args = ['new-pane', ...modal, ...head, ...boxArgs(box), '-B', ctx.config.look.border, cmd]
  } else {
    const size = at !== undefined && 'cells' in at ? String(at.cells) : sizeArg(block.size)
    args = ['split-window', '-d', ...head, ...splitArgs(block.place), '-l', size, cmd]
  }
  const id = ctx.t(args).trim()
  ctx.t(['set-option', '-p', '-t', id, BLOCK, name])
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
function settingsFor(ctx: Context, pane: Pane): Pick<Block, 'width' | 'height' | 'anchor' | 'marginX' | 'marginY' | 'place' | 'size'> {
  return (
    ctx.config.blocks.find(b => b.name === pane.block) ?? {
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
  if (pane === undefined) throw new WorkspaceError(`no pane ${id} in Claude Code's window`)
  return pane
}

/** Floats a tiled pane, or docks a floating one where its block belongs. */
export function toggleFloat(ctx: Context, id: string): 'floating' | 'docked' {
  const pane = paneById(ctx, id)
  if (pane.isMain) throw new WorkspaceError("Claude Code's pane stays in the layout")
  const s = settingsFor(ctx, pane)
  if (!pane.isFloating) {
    const [winW, winH] = windowSize(ctx)
    const anchor = s.place === 'float' || s.place === 'modal' ? s.anchor : 'top-right'
    const box = floatBox(s, winW, winH, anchor)
    ctx.t(['break-pane', '-d', '-W', '-s', pane.id, ...boxArgs(box)])
    ctx.t(['set-option', '-p', '-t', pane.id, ANCHOR, anchor])
    return 'floating'
  }
  // join-pane alone puts it back at the bottom: say where it belongs.
  const place = s.place === 'float' || s.place === 'modal' ? 'right' : s.place
  const size = s.place === 'float' || s.place === 'modal' ? '35%' : sizeArg(s.size)
  ctx.t(['join-pane', '-d', '-s', pane.id, '-t', ctx.main, ...splitArgs(place), '-l', size])
  return 'docked'
}

/** Moves a floating pane to the next corner, or swaps a tiled one with the next pane. */
export function move(ctx: Context, id: string): string {
  const pane = paneById(ctx, id)
  if (!pane.isFloating) {
    if (pane.isMain) throw new WorkspaceError("Claude Code's pane stays where it is: move a block instead")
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

export type SavedBlock = { block: string; isFloating: boolean; box?: Box; cells?: number }

/** Which blocks are shown and where. */
export function snapshot(ctx: Context): SavedBlock[] {
  return panes(ctx.t, ctx.main)
    .filter(p => p.block !== '')
    .map(p => {
      if (p.isFloating) {
        return { block: p.block, isFloating: true, box: { x: p.left - 1, y: p.top - 1, w: p.width + 2, h: p.height + 2 } }
      }
      const place = settingsFor(ctx, p).place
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

/** Shows the blocks that show on `event` and are not up yet. */
export function onEvent(ctx: Context, event: string, vars: Readonly<Record<string, string>>): string[] {
  keepVars(ctx, vars)
  const shown: string[] = []
  for (const b of ctx.config.blocks) {
    if (b.show.includes(event) && show(ctx, b.name, 'event', vars).isNew) shown.push(b.name)
  }
  return shown
}

/** A tmux double-quoted string: `$`, `~`, `"` and `\` escaped. */
export function tmuxQuote(s: string): string {
  return `"${s.replace(/[\\"$~]/g, c => `\\${c}`)}"`
}

/** `display-menu` and its items: the blocks by key, then float/dock, move, save, restore. */
export function menuArgs(config: Config, cli: string): string[] {
  // Quiet: tmux shows what run-shell prints in the pane; the answer goes to the status line.
  const run = (args: string) => `run-shell -b ${tmuxQuote(`${shellQuote(cli)} --quiet ${args}`)}`
  const items: string[] = []
  for (const b of config.blocks) items.push(b.title, b.key ?? '', run(`toggle ${shellQuote(b.name)}`))
  items.push('')
  items.push('float / dock', 'x', run('toggle-float --pane #{pane_id}'))
  items.push('move', 'm', run('move --pane #{pane_id}'))
  items.push('')
  items.push('save layout', 's', run('save'))
  items.push('restore layout', 'r', run('restore'))
  return ['display-menu', '-b', config.look.menuBorder, '-T', ' workspace ', '-x', 'C', '-y', 'C', ...items]
}

/** The global options the look sets, with their values. */
export function lookOptions(config: Config): [string, string][] {
  const { look } = config
  return [
    ...(look.titles
      ? ([
          ['pane-border-status', 'top'],
          ['pane-border-format', ' #{pane_title} '],
        ] as [string, string][])
      : []),
    ['pane-border-lines', look.border],
    ['pane-border-style', `fg=${look.inactive}`],
    ['pane-active-border-style', `fg=${look.active}`],
  ]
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
 * Sets the look and binds prefix + key to the menu. What it changes is kept in
 * `@ws-saved-*` and `@ws-key-before`, so `unbind` puts it back; binding again
 * undoes the last binding first.
 */
export function bind(t: Tmux, config: Config, cli: string, configPath: string): void {
  // An older server keeps git-map's and bg-log's own windows: nothing is bound.
  const version = t(['display-message', '-p', '#{version}']).trim()
  if (!isSupported(version)) {
    throw new WorkspaceError(`the tmux server is ${version}; the workspace needs 3.8 or newer (restart tmux after upgrading)`)
  }
  if (option(t, '@ws-cli') !== '') unbind(t)
  for (const [name, value] of lookOptions(config)) {
    t(['set-option', '-g', `${SAVED}${name}`, option(t, name)])
    t(['set-option', '-g', name, value])
  }
  const key = config.look.key
  let before = ''
  try {
    before = t(['list-keys', '-T', 'prefix', key]).trim()
  } catch {
    // Not bound before.
  }
  t(['set-option', '-g', '@ws-key', key])
  t(['set-option', '-g', '@ws-key-before', before])
  t(['bind-key', '-T', 'prefix', key, ...menuArgs(config, cli)])
  t(['set-option', '-g', '@ws-cli', cli])
  t(['set-option', '-g', '@ws-config', configPath])
}

/** Undoes `bind`: the key's old binding and the options' old values come back. */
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
  const key = option(t, '@ws-key')
  const before = option(t, '@ws-key-before')
  if (key !== '') {
    t(['unbind-key', '-T', 'prefix', key])
    if (before !== '') t(['source-file', '-'], `${before}\n`)
  }
  for (const name of ['@ws-key', '@ws-key-before', '@ws-cli', '@ws-config']) t(['set-option', '-g', '-u', name])
  return true
}

/** The first client attached to the session `pane` is in, for the menu. */
export function clientOf(t: Tmux, pane: string): string {
  const session = t(['display-message', '-p', '-t', pane, '#{session_id}']).trim()
  return t(['list-clients', '-t', session, '-F', '#{client_name}']).split('\n')[0]?.trim() ?? ''
}
