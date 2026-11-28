// `menu`: the workspace menu in a popup. Without --wait it starts itself
// again in the background (the popup holds whoever opens it until it
// closes); with --wait it opens the popup and runs the choice once it is gone.

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { CLI, ROOT, shellQuote } from '../kit.ts'
import { menuItems, menuPopupArgs } from '../menu/items.ts'
import { clientOf, panes } from '../workspace/panes.ts'
import { here } from './command.ts'
import type { Handler } from './command.ts'
import { savedLayouts } from './layouts.ts'

export const menu: Handler = (a, { t }) => {
  const h = here(a, t)
  const { ctx, config } = h
  const all = panes(t, ctx.main)
  const id = h.target()
  const pane = all.find(p => p.id === id) ?? { id, isMain: false, isFloating: false, block: '' }
  const client = a.client ?? clientOf(t, ctx.main)
  if (!a.wait) {
    // The popup holds whoever opens it until it closes: /ws must not wait.
    const again = ['--quiet', 'menu', '--main', ctx.main, '--pane', id, '--client', client, '--at', a.at, '--wait']
    t(['run-shell', '-b', [CLI, ...again].map(shellQuote).join(' ')])
    return ''
  }
  const view = { config, cli: CLI, shown: new Set(all.filter(p => p.block !== '').map(p => p.block)), pane, saved: savedLayouts(), client, at: a.at }
  const items = menuItems(view)
  const dir = mkdtempSync(join(tmpdir(), 'tmux-workspace-menu-'))
  try {
    writeFileSync(join(dir, 'items.json'), JSON.stringify(items))
    const ui = [process.execPath, '--experimental-strip-types', '--no-warnings', join(ROOT, 'src', 'menu', 'ui.ts'), dir]
    t(menuPopupArgs(view, items, ui.map(shellQuote).join(' ')))
    const chosen = existsSync(join(dir, 'chosen')) ? items[Number(readFileSync(join(dir, 'chosen'), 'utf8'))] : undefined
    // Run once the popup is gone: a command opening its own popup needs the client free.
    if (chosen !== undefined && chosen.command !== '') t(['source-file', '-'], chosen.command)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  return ''
}
