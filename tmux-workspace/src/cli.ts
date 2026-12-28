// tmux-workspace: blocks around a coding agent in tmux. See README.md.
//
// The command line is read once (args.ts) and its command looked up in one
// table; each command is a handler in src/commands/. `run` answers a
// command at once, for the agents' hooks and the tests; the entry point
// (cli/main.ts) also starts the ones that last.

import { parseCommandLine } from './args.ts'
import type { Parsed } from './args.ts'
import { adapter } from './commands/adapter.ts'
import { launch, run as runCommand, spawn } from './commands/agents.ts'
import { attach, detach } from './commands/attach.ts'
import { adapt, close, event, hide, list, move, resize, set, show, toggle, toggleFloat } from './commands/blocks.ts'
import type { Answer, Deps, Handler } from './commands/command.ts'
import { bind, check, init, keys, unbind } from './commands/config.ts'
import { doctor, version } from './commands/doctor.ts'
import { layout, layouts, restore, save } from './commands/layouts.ts'
import { menu } from './commands/menu.ts'
import { plugin } from './commands/plugin.ts'
import { setup } from './commands/setup.ts'
import { watch } from './commands/watch.ts'
import { WorkspaceError } from './kit.ts'
import type { Adapter } from './kit.ts'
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
  save [name]         remember which blocks are shown and where, under that
                      name (default: default), and, with [workspace].remember,
                      as this project's layout, the one its next session
                      opens with
  restore [name]      bring back what save remembered under that name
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

/** Every command, by its name: the help's list, in one table. */
const COMMANDS: Readonly<Record<string, Handler>> = {
  help: (_, d) => usage(d.adapters),
  show,
  hide,
  toggle,
  'toggle-float': toggleFloat,
  move,
  close,
  resize,
  layout,
  layouts,
  save,
  restore,
  event,
  set,
  menu,
  list,
  run: runCommand,
  watch,
  plugin,
  adapter,
  attach,
  detach,
  adapt,
  keys,
  bind,
  unbind,
  launch,
  spawn,
  setup,
  doctor,
  version,
  init,
  check,
}

/** The commands' names, as the help lists them. */
export const COMMAND_NAMES = Object.keys(COMMANDS)

/** Looks up the command line's command and hands it over; answers what it answers. */
export function dispatch(a: Parsed, d: Deps): Answer {
  const handler = COMMANDS[a.command === '' ? 'help' : a.command]
  if (handler === undefined) throw new WorkspaceError(`unknown command "${a.command}"\n\n${usage(d.adapters)}`)
  return handler(a, d)
}

/**
 * Runs one command; answers what to print. `adapters`: the list the entry
 * point hands over (cli/main.ts), for the commands that need it; without it
 * they fail rather than find no adapter. A command that lasts (run, watch,
 * setup, launch) is not started: only the command itself starts it.
 */
export function run(argv: readonly string[], t: Tmux = runner(), adapters?: readonly Adapter[]): string {
  const a = parseCommandLine(argv)
  const answer = dispatch(a, { t, adapters, run: (words, tt) => run(words, tt, adapters) })
  if (typeof answer === 'string') return answer
  if ('text' in answer) return answer.text
  throw new WorkspaceError(`${a.command} is started from the command line: ${LASTING_USAGE[a.command] ?? `tmux-workspace ${a.command}`}`)
}

/** How the commands that last are started, for the one who tried them through `run`. */
const LASTING_USAGE: Readonly<Record<string, string>> = {
  run: 'tmux-workspace run -- <command>',
  setup: 'tmux-workspace setup [--yes] [--undo]',
  watch: 'tmux-workspace watch [--main %N]',
  launch: 'tmux-workspace launch <agent> [args…]',
}
