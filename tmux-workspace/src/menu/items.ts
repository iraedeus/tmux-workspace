// The workspace menu's items, built each time it opens, and the popup it
// runs in (view.ts draws it, ui.ts takes its keys).

import type { Config } from '../config.ts'
import { shellQuote } from '../kit.ts'
import { tmuxQuote } from '../tmux.ts'
import type { Pane } from '../workspace/panes.ts'
import { menuSize } from './view.ts'
import type { MenuItem } from './view.ts'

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
 * this pane, the layouts on 1 to 9, and saving one (for this project too,
 * when it remembers its layout). Each item's command is a tmux command, run
 * once the menu has closed, outside any client: the ones that need a client
 * name it.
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
  // `default` prefilled, as `save` and `restore` with no name: Enter at
  // every save keeps one entry in the menu, not one more each time.
  const [label, prompt] = config.look.remember
    ? ['save layout for this project…', 'for this project, and in the menu as:']
    : ['save layout…', 'save layout in the menu as:']
  items.push(item(label, 's', `command-prompt -t ${client} -p "${prompt}" -I default ${tmuxQuote(`run-shell -b ${tmuxQuote(shell('save %1'))}`)}`))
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
