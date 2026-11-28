// How the workspace looks and which keys it binds: the panes' borders and
// titles, the menu key, the mouse, the resize hook; bind sets them and keeps
// what was there, unbind puts it back. keysText lists the keys.

import type { Config } from '../config.ts'
import { shellQuote, WorkspaceError } from '../kit.ts'
import { withServerLock } from '../lock.ts'
import { isSupported, tmuxQuote } from '../tmux.ts'
import type { Tmux } from '../tmux.ts'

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

/** bind takes up to a second; several agents may wait for each other. */
const BIND_LOCK = { waitMs: 15_000 }

function option(t: Tmux, name: string): string {
  return t(['show-options', '-g', '-v', '-q', name]).replace(/\n$/, '')
}

/**
 * Sets the look and binds the menu key and the mouse. What it changes is kept
 * in `@ws-saved-*` and `@ws-before-N`, so `unbind` puts it back; binding again
 * undoes the last binding first.
 */
export function bind(t: Tmux, config: Config, cli: string, configPath: string): void {
  // Agents starting at once bind at once: one at a time, or each saves the
  // look another has set already, and unbind cannot bring it back.
  withServerLock(t, 'bind', () => bindNow(t, config, cli, configPath), BIND_LOCK)
}

function bindNow(t: Tmux, config: Config, cli: string, configPath: string): void {
  // An older server keeps git-map's own windows: nothing is bound.
  const version = t(['display-message', '-p', '#{version}']).trim()
  if (!isSupported(version)) {
    throw new WorkspaceError(`the tmux server is ${version}; the workspace needs 3.8 or newer (restart tmux after upgrading)`)
  }
  if (option(t, '@ws-cli') !== '') unbindNow(t)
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
  return withServerLock(t, 'bind', () => unbindNow(t), BIND_LOCK)
}

function unbindNow(t: Tmux): boolean {
  if (option(t, '@ws-cli') === '') return false
  const names = t(['show-options', '-g'])
    .split('\n')
    .map(l => l.split(' ')[0] ?? '')
    .filter(n => n.startsWith(SAVED))
  for (const name of names) {
    const was = option(t, name)
    // Nothing kept (it had no value of its own): tmux's default comes back.
    if (was === '') t(['set-option', '-g', '-u', name.slice(SAVED.length)])
    else t(['set-option', '-g', name.slice(SAVED.length), was])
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
