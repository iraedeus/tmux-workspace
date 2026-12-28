// The workspace's model of a window: its panes, the marks the workspace keeps
// on them (@ws-*), the agent's pane, the values handed over for the block
// commands, and the context every command acts in.

import type { Block, Config } from '../config.ts'
import { shellQuote, WorkspaceError } from '../kit.ts'
import type { Tmux } from '../tmux.ts'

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

/** Pane options the workspace keeps its marks in. */
export const BLOCK = '@ws-block'

const MAIN = '@ws-main'

export const ANCHOR = '@ws-anchor'

/** A floating pane's size as + and - left it, borders included (`40x12`). */
export const SIZE = '@ws-size'

export const STRIP = '@ws-strip'

/** Marks a block floated because the window got narrow, to dock it back. */
export const NARROWED = '@ws-narrowed'

/** On the agent's pane: the layout's shape as attach left it, to tell at detach whether the person changed it. */
export const ATTACHED = '@ws-attached-layout'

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

/** `{name}` in a block's command, each value shell-quoted; an unknown name is empty. */
export function expand(cmd: string, vars: Readonly<Record<string, string>>): string {
  return cmd.replace(/\{([A-Za-z0-9_]+)\}/g, (_, name: string) => shellQuote(vars[name] ?? ''))
}

export type Context = {
  t: Tmux
  config: Config
  main: string
}

export function blockNamed(ctx: Context, name: string): Block {
  const block = ctx.config.blocks.find(b => b.name === name)
  if (block === undefined) {
    const have = ctx.config.blocks.map(b => b.name)
    const hint = have.length === 0 ? 'no blocks: add a plugin with `tmux-workspace plugin add <folder>`' : `blocks: ${have.join(', ')}`
    throw new WorkspaceError(`no block "${name}" in the config (${hint})`)
  }
  return block
}

export function windowSize(ctx: Context): [number, number] {
  const [w = '0', h = '0'] = ctx.t(['display-message', '-p', '-t', ctx.main, '#{window_width} #{window_height}']).trim().split(' ')
  return [Number(w), Number(h)]
}

/** Values mods handed over (`--set state=...`), kept on the main pane. */
export function storedVars(ctx: Context): Record<string, string> {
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

/** The block's settings for a pane, or the defaults for a pane that is no block. */
export function settingsFor(ctx: Context, pane: Pane): Block {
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

export function paneById(ctx: Context, id: string): Pane {
  const pane = panes(ctx.t, ctx.main).find(p => p.id === id)
  if (pane === undefined) throw new WorkspaceError(`no pane ${id} in the agent's window`)
  return pane
}

/** The first client attached to the session `pane` is in, for the menu. */
export function clientOf(t: Tmux, pane: string): string {
  const session = t(['display-message', '-p', '-t', pane, '#{session_id}']).trim()
  return t(['list-clients', '-t', session, '-F', '#{client_name}']).split('\n')[0]?.trim() ?? ''
}
