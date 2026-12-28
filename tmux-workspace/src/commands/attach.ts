// `attach` and `detach`: an agent's pane joins the workspace (marked, bound,
// the project's last layout back) and leaves it (the layout remembered, the
// blocks hidden).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { EVENTS_VERSION } from '../events.ts'
import { CLI } from '../kit.ts'
import { record } from '../notify.ts'
import { applyLayout, projectFile, restore, shape, snapshot } from '../workspace/layout.ts'
import type { SavedBlock } from '../workspace/layout.ts'
import { bind } from '../workspace/look.ts'
import { ATTACHED, isMarkedMain, keepVars, markMain, unmarkMain } from '../workspace/panes.ts'
import type { Context } from '../workspace/panes.ts'
import { adapt, hideAll } from '../workspace/place.ts'
import { here } from './command.ts'
import type { Handler } from './command.ts'

/** Keeps the layout's shape on the agent's pane, as attach leaves it. */
function keepShape(ctx: Context): void {
  ctx.t(['set-option', '-p', '-t', ctx.main, ATTACHED, JSON.stringify(shape(ctx))])
}

/**
 * Whether the person changed the layout since attach: showed, hid, floated,
 * docked or moved a block, or put another layout up. A pane attached before
 * the shape was kept has none ('', which no shape is): it counts as changed,
 * as every session did.
 */
function isChanged(ctx: Context): boolean {
  return ctx.t(['show-options', '-p', '-qv', '-t', ctx.main, ATTACHED]).trim() !== JSON.stringify(shape(ctx))
}

export const attach: Handler = (a, { t }) => {
  const { ctx, config, path } = here(a, t)
  // bind first: on a server too old it refuses, and nothing is marked.
  bind(t, config, CLI, path)
  // Attached already (run and the agent's own hooks both attach): the
  // layout is the person's by now, not the remembered one.
  const isAttached = isMarkedMain(t, ctx.main)
  markMain(t, ctx.main)
  if (a.agent !== undefined) keepVars(ctx, { agent: a.agent })
  if (!isAttached) {
    const cwd = t(['display-message', '-p', '-t', ctx.main, '#{pane_current_path}']).trim()
    record(t, { v: EVENTS_VERSION, kind: 'attach', main: ctx.main, vars: { agent: a.agent ?? '', cwd }, at: Date.now() }, config)
  }
  if (isAttached) return `${ctx.main} is the agent's pane already`
  const remembered = projectFile(t, ctx.main)
  if (config.look.remember && existsSync(remembered)) {
    restore(ctx, JSON.parse(readFileSync(remembered, 'utf8')) as SavedBlock[])
  } else if (config.look.startLayout !== undefined) {
    applyLayout(ctx, config.look.startLayout)
  }
  adapt(ctx)
  keepShape(ctx)
  return `${ctx.main} is the agent's pane`
}

export const detach: Handler = (a, { t }) => {
  const { ctx, config } = here(a, t)
  // Once: a second detach (run and the agent's own hooks both send one)
  // would remember a layout with nothing shown.
  if (!isMarkedMain(t, ctx.main)) return `${ctx.main} is not attached: nothing to hide`
  // A session that left the layout as it found it does not overwrite the
  // one another session there may have changed since.
  if (config.look.remember && isChanged(ctx)) {
    const file = projectFile(t, ctx.main)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, `${JSON.stringify(snapshot(ctx), null, 2)}\n`)
  }
  const hidden = hideAll(ctx)
  unmarkMain(t, ctx.main)
  t(['set-option', '-p', '-u', '-t', ctx.main, ATTACHED])
  record(t, { v: EVENTS_VERSION, kind: 'detach', main: ctx.main, vars: {}, at: Date.now() }, config)
  return `hid ${hidden.join(', ') || 'nothing'}`
}
