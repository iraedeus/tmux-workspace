// The commands on the blocks of the agent's window: show, hide, toggle,
// float, move, close, resize, adapt to the window's width, list; and `set`
// and `event`, which hand values over and show the blocks of an event.

import { join } from 'node:path'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'

import { canonicalEvent, isEventName } from '../config.ts'
import { EVENTS_VERSION } from '../events.ts'
import { WorkspaceError } from '../kit.ts'
import { withLock } from '../lock.ts'
import { record } from '../notify.ts'
import { keepVars, panes } from '../workspace/panes.ts'
import { adapt as adaptToWidth, close as closePane, hide as hideBlock, move as movePane, onEvent, resize as resizePane, show as showBlock, toggle as toggleBlock, toggleFloat as toggleFloating } from '../workspace/place.ts'
import { here } from './command.ts'
import type { Handler } from './command.ts'

export const show: Handler = (a, { t }) => {
  const h = here(a, t)
  showBlock(h.ctx, h.block(), 'key', a.vars)
  return ''
}

export const hide: Handler = (a, { t }) => {
  const h = here(a, t)
  hideBlock(h.ctx, h.block())
  return ''
}

export const toggle: Handler = (a, { t }) => {
  const h = here(a, t)
  return toggleBlock(h.ctx, h.block())
}

export const toggleFloat: Handler = (a, { t }) => {
  const h = here(a, t)
  return toggleFloating(h.ctx, h.target())
}

export const move: Handler = (a, { t }) => {
  const h = here(a, t)
  return movePane(h.ctx, h.target())
}

export const close: Handler = (a, { t }) => {
  const h = here(a, t)
  return closePane(h.ctx, h.target())
}

export const resize: Handler = (a, { t }) => {
  const h = here(a, t)
  return resizePane(h.ctx, h.target(), a.rest[0] ?? '')
}

export const adapt: Handler = (a, { t }) => {
  const { ctx } = here(a, t)
  // The resize hook starts one per resize, several at once while a window
  // is dragged: one at a time, each reads the window as it is by then.
  const server = t(['display-message', '-p', '#{pid}']).trim()
  const locks = join(process.env.XDG_RUNTIME_DIR || tmpdir(), 'tmux-workspace')
  mkdirSync(locks, { recursive: true })
  return withLock(join(locks, `adapt-${server}-${ctx.main}`), () => adaptToWidth(ctx))
}

export const list: Handler = (a, { t }) => {
  const { ctx, config } = here(a, t)
  return config.blocks
    .map(b => {
      const p = panes(t, ctx.main).find(x => x.block === b.name)
      const where = p === undefined ? 'hidden' : `${p.id} ${p.isFloating ? 'floating' : 'tiled'} ${p.width}x${p.height}`
      return `${b.key ?? ' '} ${b.name.padEnd(12)} ${where}`
    })
    .join('\n')
}

export const set: Handler = (a, { t }) => {
  const { ctx, config } = here(a, t)
  keepVars(ctx, a.vars)
  record(t, { v: EVENTS_VERSION, kind: 'set', main: ctx.main, vars: a.vars, at: Date.now() }, config)
  return ''
}

export const event: Handler = (a, { t }) => {
  const { ctx, config } = here(a, t)
  const name = a.rest[0]
  if (name === undefined) throw new WorkspaceError('event needs a name')
  if (!isEventName(name)) throw new WorkspaceError(`"${name}" is not an event name: lowercase words joined by dots`)
  const shown = onEvent(ctx, name, a.vars).join(', ')
  record(t, { v: EVENTS_VERSION, kind: 'event', name: canonicalEvent(name), main: ctx.main, vars: a.vars, at: Date.now() }, config)
  return shown
}
