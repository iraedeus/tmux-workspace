// tmux-workspace: blocks around a coding agent in tmux. See README.md.

import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { canonicalEvent, isEventName, userConfigPath } from './config.ts'
import type { Config } from './config.ts'
import { diagnose, gatherFacts, renderDoctor } from './doctor.ts'
import { CLI, ROOT, shellQuote, stateDir, version, WorkspaceError } from './kit.ts'
import type { Adapter } from './kit.ts'
import { appendRecord, EVENTS_VERSION, eventsPath, watchEvents } from './events.ts'
import type { EventRecord } from './events.ts'
import { loadConfig } from './load.ts'
import { addPlugin, registryPath, removePlugin } from './registry.ts'
import { spawn, spawnDone } from './spawn.ts'
import { withLock } from './lock.ts'
import { menuItems, menuPopupArgs } from './menu/items.ts'
import { applyLayout, projectKey, restore, snapshot } from './workspace/layout.ts'
import type { SavedBlock } from './workspace/layout.ts'
import { bind, keysText, unbind } from './workspace/look.ts'
import { clientOf, expand, isMarkedMain, keepVars, mainPane, markMain, panes, unmarkMain } from './workspace/panes.ts'
import type { Context } from './workspace/panes.ts'
import { adapt, close, hide, hideAll, move, onEvent, resize, show, toggle, toggleFloat } from './workspace/place.ts'
import { runner } from './tmux.ts'
import type { Tmux } from './tmux.ts'

/** The help, with the adapters `adapter install` puts in their agents' config. */
function usage(adapters: readonly Adapter[] = []): string {
  const installed = adapters.filter(a => a.install !== undefined)
  return `usage: tmux-workspace <command> [options]

  show <block>        show a block where the config puts it
  hide <block>        hide it
  toggle <block>      show or hide it
  toggle-float        float the pane, or dock a floating one   (--pane %N)
  move                move a floating pane to the next corner,
                      or swap a tiled one with the next pane   (--pane %N)
  close               hide the block in the pane                (--pane %N)
  resize + | -        make the pane bigger or smaller: a tiled one along
                      its strip, a floating one both ways       (--pane %N)
  layout <name>       show a layout's blocks and hide the rest (from the
                      config, or one saved with save)
  layouts             the layouts by key
  save [name]         remember which blocks are shown and where
  restore [name]      bring back what save remembered
  event <name>        show the blocks that show on it (git.change,
                      turn.end, or any name a plugin sends)
  set                 keep the --set values for the block commands
  menu [--wait]       open the menu                 (--pane %N, --client, --at pane);
                      --wait: stay until it closes, then run the choice
  list                the blocks and where they are
  run -- <cmd…>       run an agent's CLI in this pane with the workspace
                      around it: attach, git.change from the repository,
                      detach when it ends; outside tmux, in a new session
                      (--agent NAME, default the command's; --no-git)
  watch               the events and the values handed over, as JSON lines,
                      as they come (--main %N: that pane's only; --since
                      start: what is written already first)
  watch --path        where this server's events file is, for a plugin that
                      reads it itself
  plugin add <folder>  add the plugin in that folder (its workspace.toml):
                      its blocks join the config; again from a new folder,
                      it replaces the old one
  plugin remove <name>
  plugin list         the plugins, where each came from, what was left out
  adapter install|remove ${installed.map(a => a.name).join('|') || '<adapter>'}
                      add an adapter's hooks to its agent's hooks.json, or
                      take them out${installsTo(installed)}
  attach              mark this pane as the agent's, bind, and bring back
                      the project's last layout (or the start layout)
  detach              remember the project's layout, hide the blocks
  adapt               float the strips in a narrow window, dock them once wide
  keys [--wait]       every key the config gives
  bind                set the look and prefix + key → menu
  unbind              put the look and the key back as they were
  launch <agent> [args…]
                      the agent from a terminal, in a session of its own on
                      the workspace's tmux server (socket tmux-workspace),
                      kept out of sight; inside tmux, or for a subcommand
                      that is no session (codex exec, claude -p), as it is
  spawn <branch>      an agent in a git worktree of its own beside the
                      repository (../<repo>.<branch>), in a window of its
                      own: the pane's agent, or --agent NAME, or -- <command>
  spawn <branch> --done
                      take a clean worktree away with its windows; the
                      branch stays
  setup [--yes]       the command on PATH, the bind line in tmux's config, the
                      adapters of the agents found: asks before each
  setup --undo        put back what setup did
  doctor              what works and what does not, and what to do about it
                      (exits 1 when something is ✗)
  version             this tmux-workspace's version and folder (also --version)
  init                write a short config of examples to ~/.config/tmux-workspace
  check               read the config and say what is wrong with it

options:
  --main %N           the agent's pane (default: the marked one in the window)
  --pane %N           the pane a command acts on (default: the active one)
  --set name=value    a value for {name} in block commands (repeatable)
  --agent NAME        attach, run: the agent in the pane, {agent} in block commands
  --client NAME       the tmux client to open the menu on
  --at centre|pane    the menu in the middle, or at the pane's top left
  --quiet             answer on the tmux status line (the menu uses it)`
}

/** Where each adapter installs to, for the help: " (Codex: …;", then a line each, the last closing ")". */
function installsTo(adapters: readonly Adapter[]): string {
  const places = adapters.flatMap(a => (a.installsTo === undefined ? [] : [a.installsTo]))
  if (places.length === 0) return ''
  return ` (${places.join(`;\n${' '.repeat(22)}`)})`
}

/** What `init` writes: a short config of examples, over the default one. */
const INIT_CONFIG = join(ROOT, 'config.init.toml')


type Parsed = {
  command: string
  rest: string[]
  main?: string
  pane?: string
  client?: string
  at: 'centre' | 'pane'
  vars: Record<string, string>
  /** Answer on the tmux status line, not on stdout: for key bindings and the menu. */
  quiet: boolean
  /** keys: wait for a key before leaving (in a popup). */
  wait: boolean
  /** attach, run: which agent the pane runs (`claude-code`, `codex`): {agent} in block commands. */
  agent?: string
  /** run: the agent's command line, everything after `--`. */
  agentCommand?: string[]
  /** run: send no git.change from watching the repository. */
  noGit: boolean
  /** watch: from the file's start, not from now. */
  since: 'now' | 'start'
  /** watch: say where the events file is, and go. */
  path: boolean
  /** setup: yes to every question. */
  yes: boolean
  /** setup: put back what setup did. */
  undo: boolean
  /** spawn: take the worktree away instead. */
  done: boolean
}

export function parseArgs(argv: readonly string[]): Parsed {
  const out: Parsed = { command: '', rest: [], vars: {}, quiet: false, wait: false, noGit: false, at: 'centre', since: 'now', path: false, yes: false, undo: false, done: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? ''
    const value = () => {
      const v = argv[++i]
      if (v === undefined) throw new WorkspaceError(`${a} needs a value`)
      return v
    }
    if (a === '--') {
      out.agentCommand = argv.slice(i + 1)
      break
    }
    if (a === '--quiet') out.quiet = true
    else if (a === '--no-git') out.noGit = true
    else if (a === '--agent') {
      const agent = value()
      if (!/^[a-z][a-z0-9-]*$/.test(agent)) throw new WorkspaceError(`--agent takes a name of lowercase letters, digits and -, not "${agent}"`)
      out.agent = agent
    }
    else if (a === '--wait') out.wait = true
    else if (a === '--yes') out.yes = true
    else if (a === '--undo') out.undo = true
    else if (a === '--done') out.done = true
    else if (a === '--path') out.path = true
    else if (a === '--since') {
      const since = value()
      if (since !== 'now' && since !== 'start') throw new WorkspaceError(`--since takes now or start, not "${since}"`)
      out.since = since
    }
    else if (a === '--main') out.main = value()
    else if (a === '--pane') out.pane = value()
    else if (a === '--client') out.client = value()
    else if (a === '--at') {
      const at = value()
      if (at !== 'centre' && at !== 'pane') throw new WorkspaceError(`--at takes centre or pane, not "${at}"`)
      out.at = at
    }
    else if (a === '--set') {
      const pair = value()
      const at = pair.indexOf('=')
      if (at <= 0) throw new WorkspaceError(`--set takes name=value, not "${pair}"`)
      out.vars[pair.slice(0, at)] = pair.slice(at + 1)
    } else if (a.startsWith('--')) throw new WorkspaceError(`unknown option ${a}`)
    else if (out.command === '') out.command = a
    else out.rest.push(a)
  }
  return out
}

/** The layouts saved with `save`, by name. */
function savedLayouts(): string[] {
  try {
    return readdirSync(join(stateDir(), 'layouts'))
      .filter(f => f.endsWith('.json'))
      .map(f => f.slice(0, -'.json'.length))
      .sort()
  } catch {
    return []
  }
}

/** Where a project's layout is remembered: by its git root, else its folder. */
function projectFile(t: Tmux, main: string): string {
  const cwd = t(['display-message', '-p', '-t', main, '#{pane_current_path}']).trim()
  let root = cwd
  try {
    root = execFileSync('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || cwd
  } catch {
    // Not a repository: the folder is the project.
  }
  return join(stateDir(), 'projects', `${projectKey(root)}.json`)
}

function layoutFile(name: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(name)) throw new WorkspaceError(`a layout name takes letters, digits, - and _: "${name}"`)
  return join(stateDir(), 'layouts', `${name}.json`)
}

/** `adapter install|remove <name>`: an adapter installed into its agent's own config, or what to do for one the agent installs. */
function adapterCommand(rest: readonly string[], adapters: readonly Adapter[], env: NodeJS.ProcessEnv = process.env): string {
  const [verb, name] = rest
  const adapter = adapters.find(a => a.name === name)
  if (adapter?.installHint !== undefined) return adapter.installHint
  if (adapter?.install === undefined || adapter.remove === undefined) {
    const names = adapters.filter(a => a.install !== undefined).map(a => a.name)
    throw new WorkspaceError(`adapter takes install or remove and an adapter: ${names.join(', ')} (not "${name ?? ''}")`)
  }
  if (verb === 'install') return adapter.install(env)
  if (verb === 'remove') return adapter.remove(env)
  throw new WorkspaceError(`adapter takes install or remove, not "${verb ?? ''}"`)
}

/** The adapters a command needs: the ones handed over, or a failure that says so. */
function needs(adapters: readonly Adapter[] | undefined, command: string): readonly Adapter[] {
  if (adapters === undefined) throw new WorkspaceError(`${command} needs the adapters: run it as the tmux-workspace command`)
  return adapters
}

/** The events file of the tmux server `t` talks to. */
function serverEvents(t: Tmux): string {
  const socket = t(['display-message', '-p', '#{socket_path}']).trim()
  if (socket === '') throw new WorkspaceError('no tmux server to watch')
  return eventsPath(stateDir(), socket)
}

/** Writes an event or a `set` down for `watch`; a failure to never stands in the way of what was done. */
function record(t: Tmux, r: EventRecord, config?: Config): void {
  try {
    appendRecord(serverEvents(t), r)
  } catch {
    // No server to name the file by, or the state folder will not take it.
  }
  if (config !== undefined) runHooks(t, config, r)
}

/**
 * The plugins' hooks on this record's event (`attach`, `detach` and `set` by
 * their kinds), each in the background on the tmux server: a hook never holds
 * up the event, and one that fails fails alone. In its command: {root},
 * {main}, {event} and the values the record carried.
 */
function runHooks(t: Tmux, config: Config, r: EventRecord): void {
  const event = r.kind === 'event' ? r.name : r.kind
  for (const h of config.hooks) {
    if (!h.on.includes(event)) continue
    const cmd = expand(h.cmd, { ...r.vars, root: h.root, main: r.main, event })
    try {
      t(['run-shell', '-b', cmd])
    } catch {
      // No server: nobody to tell.
    }
  }
}

/**
 * `watch`: the server's events as JSON lines on stdout, for `--main`'s pane
 * only when given, from now or (`--since start`) from what the file holds.
 * Lasts until stdout is closed or the process is ended.
 */
export function watch(argv: readonly string[], t: Tmux = runner()): void {
  const args = parseArgs(argv)
  const path = serverEvents(t)
  const w = watchEvents(path, { since: args.since, ...(args.main === undefined ? {} : { main: args.main }) }, r => {
    process.stdout.write(`${JSON.stringify(r)}\n`)
  })
  process.stdout.on('error', () => {
    w.stop()
    process.exit(0)
  })
}

/** Binds again on a server the workspace is bound on, so a plugin's keys come and go; else nothing. */
function rebind(t: Tmux): void {
  let cli = ''
  try {
    cli = t(['show-options', '-g', '-v', '-q', '@ws-cli']).trim()
  } catch {
    return
  }
  if (cli === '') return
  const { config, path } = loadConfig()
  bind(t, config, CLI, path)
}

/** `plugin add <folder>`, `plugin remove <name>`, `plugin list`. */
function pluginCommand(rest: readonly string[], t: Tmux): string {
  const [verb, arg] = rest
  const blocks = (n: number, names: string[]) => `${n === 1 ? 'block' : 'blocks'} ${names.join(', ')}`
  if (verb === 'add') {
    if (arg === undefined) throw new WorkspaceError('plugin add needs the plugin\'s folder')
    const { plugin, was, isSame } = addPlugin(registryPath(), arg)
    const v = plugin.version === undefined ? '' : ` ${plugin.version}`
    if (isSame) return `plugin "${plugin.name}"${v} is added already`
    rebind(t)
    const names = plugin.blocks.map(b => String(b.name))
    if (was !== undefined) return `replaced plugin "${plugin.name}" ${was} with${v || ' the one in ' + plugin.root}: ${blocks(names.length, names)}`
    return `added plugin "${plugin.name}"${v}: ${blocks(names.length, names)}`
  }
  if (verb === 'remove') {
    if (arg === undefined) throw new WorkspaceError('plugin remove needs the plugin\'s name')
    if (!removePlugin(registryPath(), arg)) return `no plugin "${arg}" in the registry`
    rebind(t)
    return `removed plugin "${arg}"`
  }
  if (verb === 'list') {
    const { plugins, warnings } = loadConfig()
    const rows = plugins.map(f => {
      const on = [...new Set(f.plugin.hooks.flatMap(h => h.on))]
      return `${f.plugin.name.padEnd(14)} ${(f.plugin.version ?? '').padEnd(10)} ${f.source.padEnd(9)} ${f.plugin.root}${on.length === 0 ? '' : `  hooks: ${on.join(', ')}`}`
    })
    const out = rows.length === 0 ? ['no plugins'] : rows
    return (warnings.length === 0 ? out : [...out, 'left out:', ...warnings.map(w => `  ${w}`)]).join('\n')
  }
  throw new WorkspaceError(`plugin takes add, remove or list, not "${verb ?? ''}"`)
}

/**
 * Runs one command; answers what to print. `adapters`: the list the entry
 * point hands over (cli/main.ts), for the commands that need it; without it
 * they fail rather than find no adapter.
 */
export function run(argv: readonly string[], t: Tmux = runner(), adapters?: readonly Adapter[]): string {
  const args = parseArgs(argv)
  const { command, rest } = args
  if (command === '' || command === 'help') return usage(adapters)
  if (command === 'adapter') return adapterCommand(rest, needs(adapters, 'adapter'))
  if (command === 'plugin') return pluginCommand(rest, t)
  if (command === 'spawn') {
    const branch = rest[0]
    if (branch === undefined) throw new WorkspaceError('spawn needs a branch: tmux-workspace spawn <branch> [--agent NAME] [-- command]')
    const pane = args.pane ?? t(['display-message', '-p', '#{pane_id}']).trim()
    if (args.done) return spawnDone(t, { branch, pane })
    return spawn(t, { branch, pane, cli: CLI, adapters: needs(adapters, 'spawn'), ...(args.agent === undefined ? {} : { agent: args.agent }), ...(args.agentCommand === undefined ? {} : { command: args.agentCommand }) })
  }
  // Before the config: a plugin finds the file even while the config is broken.
  if (command === 'watch' && args.path) return serverEvents(t)
  if (command === 'version') return `tmux-workspace ${version()} (${ROOT})`
  if (command === 'doctor') {
    const list = needs(adapters, 'doctor')
    return renderDoctor(diagnose(gatherFacts(process.env, t, list), list)).text
  }
  if (command === 'init') {
    const to = userConfigPath()
    if (existsSync(to)) return `${to} is there already: nothing written`
    mkdirSync(dirname(to), { recursive: true })
    copyFileSync(INIT_CONFIG, to)
    return `wrote ${to}: it goes over the default config, so name only what you change`
  }
  const { config, path, warnings } = loadConfig()
  if (command === 'keys') return keysText(config)
  if (command === 'check') {
    const head =
      config.blocks.length === 0
        ? `${path}: no blocks: add a plugin with \`tmux-workspace plugin add <folder>\``
        : `${path}: ${config.blocks.length} blocks, ${config.blocks.map(b => b.name).join(', ')}`
    return warnings.length === 0 ? head : [head, 'left out:', ...warnings.map(w => `  ${w}`)].join('\n')
  }
  if (command === 'bind') {
    bind(t, config, CLI, path)
    return `prefix ${config.look.key} opens the workspace menu`
  }
  if (command === 'unbind') return unbind(t) ? 'the look and the key are back as they were' : 'nothing was bound'

  const ctx: Context = { t, config, main: mainPane(t, args.main, args.pane) }
  const target = () => args.pane ?? panes(t, ctx.main).find(p => p.isActive)?.id ?? ctx.main
  const block = () => {
    const name = rest[0]
    if (name === undefined) throw new WorkspaceError(`${command} needs a block name`)
    return name
  }
  switch (command) {
    case 'attach': {
      // bind first: on a server too old it refuses, and nothing is marked.
      bind(t, config, CLI, path)
      // Attached already (run and the agent's own hooks both attach): the
      // layout is the person's by now, not the remembered one.
      const isAttached = isMarkedMain(t, ctx.main)
      markMain(t, ctx.main)
      if (args.agent !== undefined) keepVars(ctx, { agent: args.agent })
      if (!isAttached) {
        const cwd = t(['display-message', '-p', '-t', ctx.main, '#{pane_current_path}']).trim()
        record(t, { v: EVENTS_VERSION, kind: 'attach', main: ctx.main, vars: { agent: args.agent ?? '', cwd }, at: Date.now() }, config)
      }
      if (isAttached) return `${ctx.main} is the agent's pane already`
      const remembered = projectFile(t, ctx.main)
      if (config.look.remember && existsSync(remembered)) {
        restore(ctx, JSON.parse(readFileSync(remembered, 'utf8')) as SavedBlock[])
      } else if (config.look.startLayout !== undefined) {
        applyLayout(ctx, config.look.startLayout)
      }
      adapt(ctx)
      return `${ctx.main} is the agent's pane`
    }
    case 'detach': {
      // Once: a second detach (run and the agent's own hooks both send one)
      // would remember a layout with nothing shown.
      if (!isMarkedMain(t, ctx.main)) return `${ctx.main} is not attached: nothing to hide`
      if (config.look.remember) {
        const file = projectFile(t, ctx.main)
        mkdirSync(dirname(file), { recursive: true })
        writeFileSync(file, `${JSON.stringify(snapshot(ctx), null, 2)}\n`)
      }
      const hidden = hideAll(ctx)
      unmarkMain(t, ctx.main)
      record(t, { v: EVENTS_VERSION, kind: 'detach', main: ctx.main, vars: {}, at: Date.now() }, config)
      return `hid ${hidden.join(', ') || 'nothing'}`
    }
    case 'adapt': {
      // The resize hook starts one per resize, several at once while a window
      // is dragged: one at a time, each reads the window as it is by then.
      const server = t(['display-message', '-p', '#{pid}']).trim()
      const locks = join(process.env.XDG_RUNTIME_DIR || tmpdir(), 'tmux-workspace')
      mkdirSync(locks, { recursive: true })
      return withLock(join(locks, `adapt-${server}-${ctx.main}`), () => adapt(ctx))
    }
    case 'show':
      show(ctx, block(), 'key', args.vars)
      return ''
    case 'hide':
      hide(ctx, block())
      return ''
    case 'toggle':
      return toggle(ctx, block())
    case 'toggle-float':
      return toggleFloat(ctx, target())
    case 'move':
      return move(ctx, target())
    case 'close':
      return close(ctx, target())
    case 'resize':
      return resize(ctx, target(), rest[0] ?? '')
    case 'layout': {
      const name = rest[0]
      if (name === undefined) throw new WorkspaceError('layout needs a name')
      if (config.layouts.some(l => l.name === name)) return `layout ${name}: ${applyLayout(ctx, name).join(', ') || 'no blocks'}`
      if (savedLayouts().includes(name)) return run(['restore', name, '--main', ctx.main], t)
      throw new WorkspaceError(`no layout "${name}" (layouts: ${[...config.layouts.map(l => l.name), ...savedLayouts()].join(', ')})`)
    }
    case 'layouts':
      return [
        ...config.layouts.map(l => `${l.key} ${l.name.padEnd(12)} ${l.blocks.join(', ') || '(no blocks)'}`),
        ...savedLayouts().map(n => `  ${n.padEnd(12)} (saved)`),
      ].join('\n')
    case 'set':
      keepVars(ctx, args.vars)
      record(t, { v: EVENTS_VERSION, kind: 'set', main: ctx.main, vars: args.vars, at: Date.now() }, config)
      return ''
    case 'event': {
      const name = rest[0]
      if (name === undefined) throw new WorkspaceError('event needs a name')
      if (!isEventName(name)) throw new WorkspaceError(`"${name}" is not an event name: lowercase words joined by dots`)
      const shown = onEvent(ctx, name, args.vars).join(', ')
      record(t, { v: EVENTS_VERSION, kind: 'event', name: canonicalEvent(name), main: ctx.main, vars: args.vars, at: Date.now() }, config)
      return shown
    }
    case 'setup':
      // It asks: main runs it, not this one-shot dispatch.
      throw new WorkspaceError('setup is started from the command line: tmux-workspace setup [--yes] [--undo]')
    case 'watch':
      // Long-lived: main runs it (watch below), not this one-shot dispatch.
      throw new WorkspaceError('watch is started from the command line: tmux-workspace watch [--main %N]')
    case 'save': {
      const file = layoutFile(rest[0] ?? 'default')
      mkdirSync(dirname(file), { recursive: true })
      const saved = snapshot(ctx)
      writeFileSync(file, `${JSON.stringify(saved, null, 2)}\n`)
      return `saved ${saved.map(s => s.block).join(', ') || 'no blocks'}`
    }
    case 'restore': {
      const file = layoutFile(rest[0] ?? 'default')
      if (!existsSync(file)) throw new WorkspaceError(`no saved layout "${rest[0] ?? 'default'}": save one first`)
      const shown = restore(ctx, JSON.parse(readFileSync(file, 'utf8')) as SavedBlock[])
      return `restored ${shown.join(', ') || 'no blocks'}`
    }
    case 'menu': {
      const all = panes(t, ctx.main)
      const id = target()
      const pane = all.find(p => p.id === id) ?? { id, isMain: false, isFloating: false, block: '' }
      const client = args.client ?? clientOf(t, ctx.main)
      if (!args.wait) {
        // The popup holds whoever opens it until it closes: /ws must not wait.
        const again = ['--quiet', 'menu', '--main', ctx.main, '--pane', id, '--client', client, '--at', args.at, '--wait']
        t(['run-shell', '-b', [CLI, ...again].map(shellQuote).join(' ')])
        return ''
      }
      const view = { config, cli: CLI, shown: new Set(all.filter(p => p.block !== '').map(p => p.block)), pane, saved: savedLayouts(), client, at: args.at }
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
    case 'list':
      return config.blocks
        .map(b => {
          const p = panes(t, ctx.main).find(x => x.block === b.name)
          const where = p === undefined ? 'hidden' : `${p.id} ${p.isFloating ? 'floating' : 'tiled'} ${p.width}x${p.height}`
          return `${b.key ?? ' '} ${b.name.padEnd(12)} ${where}`
        })
        .join('\n')
    case 'run':
      // Long-lived: main runs it (agentRun.ts), not this one-shot dispatch.
      throw new WorkspaceError('run is started from the command line: tmux-workspace run -- <command>')
    default:
      throw new WorkspaceError(`unknown command "${command}"\n\n${usage(adapters)}`)
  }
}
