# tmux-workspace

The reference: what the workspace does and every key, command and setting.
What it is, what it needs, how to install it and a first block: the
[README](../README.md) at the repository's root.

A block is any program in a tmux pane: a split beside the agent, a floating
window or a modal one over everything. A block comes from a plugin, a folder
with a `workspace.toml` ([docs/plugins.md](docs/plugins.md)), or from your
config; tmux-workspace brings none of its own. Where blocks go, their keys and
when they show by themselves is your config, over the plugins'.

## Agents from a terminal

`tmux-workspace launch <agent> [args…]` starts the agent in a session of its
own on the workspace's tmux server (socket `tmux-workspace`, its config
`tmux.conf` here: tmux out of sight), so every agent shares one server;
inside tmux, outside a terminal, or for what is no session (`codex exec`,
`claude -p`), it runs the agent as it is. Once the agent ends, what it left
on its screen is on the terminal, as without tmux (Claude Code's
`claude --resume …`), and `launch` exits with the agent's code. Close the
terminal and the agent's pane is detached, so the project's layout is
remembered as when the agent ends, and its session ends, the agent with it;
a detach of tmux's own (`prefix d`) leaves the session running on the
server. `install.sh` offers functions that
do it for `claude`, `codex` and `agy` typed in a terminal
([docs/start.md](docs/start.md#agents-from-a-terminal)). Run outside tmux,
the workspace's commands talk to that server.

## Agents

The workspace learns about the agent from an adapter ([docs/adapters.md](docs/adapters.md)):

| Agent | Adapter | It sends |
|---|---|---|
| Claude Code | this plugin's mod, `adapters/claude-code` | attach, `turn.start`, `turn.end`, `agent.ask`, detach once Claude Code ends (`/clear`, `/new` and `/resume` keep the blocks) |
| Codex | hooks in Codex's `hooks.json`: `tmux-workspace adapter install codex` | attach, `git.change`, `turn.start`, `turn.end`, `agent.ask`, detach |
| Antigravity (`agy`) | an entry in `~/.gemini/config/hooks.json`: `tmux-workspace adapter install antigravity` | attach, `git.change`, `turn.start`, `turn.end`, `agent.ask`, detach once agy ends |
| any CLI | `tmux-workspace run -- <command>` | attach, `git.change` from the repository, detach |

## Agents in worktrees

```sh
tmux-workspace spawn feat-x                  # the pane's agent, on branch feat-x
tmux-workspace spawn fix/login --agent codex # another agent
tmux-workspace spawn feat-x -- aider --model sonnet
tmux-workspace spawn feat-x --done           # take the worktree away
```

`spawn` makes a git worktree of the branch beside the repository,
`../<repo>.<branch>` (a `/` in the branch is a `-`), from the branch if it is
there, else a new branch at the pane's commit; opens a window `<repo>:<branch>`
after the pane's, and runs the agent there through `run`: the pane's agent,
the one `--agent` names, or the command after `--`. A worktree there already
with its window is only shown. `spawn <branch> --done` takes a worktree with
nothing uncommitted away with its windows; the branch stays, to merge or
drop. agents-status's list does the same with `n`.

## Keys and mouse

![The menu over Claude Code: the blocks, the layouts, saving one](../assets/menu.png)

`prefix W` (`Ctrl+B`, then `Shift+W`) opens the menu. It is built each time it
opens: `●` marks the blocks that are shown, and what it offers for the pane
depends on the pane it opened on. An item's key chooses it; so do `↑` `↓`
and `Enter`, or a click; `Esc` or `q` closes the menu.

The menu is a tmux popup, not a tmux menu: tmux 3.8 erases a menu once the
pane under it clears its screen or scrolls, as an agent's does while it
writes, and the menu stays open but unseen.

| Key | Does |
|---|---|
| `g`, `b`, … | show or hide that block (the keys are in the config) |
| `x` | float the pane, or dock a floating one into its strip |
| `m` | move a floating pane to the next corner; swap a tiled one with the next pane |
| `+` `-` | bigger or smaller: a tiled pane along its strip, a floating one both ways |
| `c` | close the block in the pane |
| `1`–`9` | switch to a layout: the config's, then the ones you saved |
| `s` | save the layout for this project's next sessions, and under a name for the menu |
| `?` | every key the config gives |

Without the prefix (`[workspace].alt`, on by default), Alt+Shift so as not to
take the prompt's Alt+B and Alt+F:

| Key | Does |
|---|---|
| `Alt+Shift+G`, `Alt+Shift+B`, … | show or hide that block |
| `Alt+1`–`Alt+9` | switch to a layout of the config |
| `Alt+Shift+W` | the menu |
| `Alt+Shift+X` | float or dock the active pane |
| ``Alt+` `` | back and forth between the agent and the block last used |

With the mouse (`[workspace].mouse`, on by default):

- each pane's title carries buttons: `[float]` or `[dock]`, `[≡]` the menu,
  `[x]` close; the agent's pane has the menu alone
- a click on a title focuses the pane, a double click floats or docks it, a
  right click opens the menu
- dragging a title moves a floating pane; dragging any other border resizes,
  as in plain tmux

Resizing from the keyboard, besides `+` and `-`: tmux's own `prefix` with
`Ctrl`+arrow (one cell) or `Alt`+arrow (five), and for floating panes
`prefix g` and then `Alt`+`1`–`4` (a quarter of the window in that corner) or
`0` (all of it).

From Claude Code's prompt: `/ws` opens the menu, `/ws git-map` shows or hides a
block, `/ws layout git` switches layouts, `/ws layouts`, `/ws save`,
`/ws restore`, `/ws list`.

## Strips and floating views

Blocks with the same `place` share one strip: two blocks on `right` stack in
one column on the right, by their `order`, each taking its `share` of the
column. Floating a block takes it out of its
strip; docking puts it back.

A block may look different while it floats: `float_cmd` runs instead of `cmd`
then. git-map's floating view is its mini-map, branches and hashes without
the subjects; docked, it is the full graph again.

## Narrow windows

Below `[workspace].narrow` columns (110 by default, 0 never) the strips float,
one block per corner, so they don't squeeze the agent; once the window is
wide again they dock back.

## Layouts

A `[[layout]]` names the blocks to show; switching to it shows them at their
places and hides the others. The menu's `1` to `9` are the config's layouts,
then the ones saved with `s` (or `tmux-workspace save <name>`), which keep
where each block was, floating ones included. A saved layout is in the menu
of every project; the name is `default` unless you give one, and saving
under a name again replaces it.

Each project remembers its layout (`[workspace].remember`): a session in which
you changed the layout leaves it when it ends, and the next session started
in that repository opens with it. Showing, hiding, floating, docking or
moving a block is a change, and so is switching to a layout, an empty one
too; resizing the window is not, nor is the size of a docked block. A
session that left the layout as it found it leaves the remembered one alone:
with two sessions in a repository, the one that ends last does not undo what
you did in the other. Saving a layout makes it the project's at once too, so
a session started there next opens with it even while this one runs. Where
nothing is remembered, `[workspace].start_layout` is the start.

```toml
[[layout]]
name = "focus"
blocks = []

[[layout]]
name = "both"
blocks = ["git-map", "agents"]
```

## Events

Something that happened, by name: `tmux-workspace event <name>` shows every
block whose `show` lists it, at its `event_place`. What sends them now:

| Event | When | Sent by |
|---|---|---|
| `git.change` | git changed: the agent ran git | git-map, `run`, the Codex and Antigravity adapters |
| `turn.start` | the agent began a turn: it works | the Claude Code, Codex and Antigravity adapters |
| `turn.end` | the agent ended its turn: your move | the Claude Code, Codex and Antigravity adapters |
| `agent.ask` | the agent asks you something, a permission say | the Claude Code, Codex and Antigravity adapters |

Any other name is an event too: lowercase words joined by dots, as
`build.failed`. A plugin or a script sends it the same way, and a block lists
it in `show`. Older configs' names still read: `task`, `git`, `plan`, and
`task.start` and `plan.new`, which nothing sends now.

```sh
tmux-workspace event build.failed --set log=/tmp/build.log   # {log} in the block's cmd
```

What an adapter hands over with `set` reaches blocks as `{name}` in their
command, and through `watch` while they are up ([docs/adapters.md](docs/adapters.md)).

## Config

Your config, `~/.config/tmux-workspace/config.toml` (or `$TMUX_WORKSPACE_CONFIG`),
goes over the plugins' blocks and the default config, so it names only what it
changes: a `[[block]]` with a block's name changes the fields it names,
`enabled = false` takes the block out, a new name is a block of your own.
`tmux-workspace init` writes a short one of examples. After a change,
`tmux-workspace check` reads it and says what was left out, and
`tmux-workspace bind` applies it. How plugins bring blocks:
[docs/plugins.md](docs/plugins.md).

The config, and a plugin's `workspace.toml`, is a subset of TOML: tables,
arrays of tables, dotted keys, strings, whole and decimal numbers, `true` and
`false`, and arrays, on one line or several. It does not read inline tables
(`{ … }`), multi-line strings (`"""`) or dates; each of those is an error
that names its line, as is anything else it cannot read.

```toml
[workspace]
key = "W"                # prefix W opens the menu
titles = true            # each pane's title in its top border
mouse = true             # buttons in the titles, double and right click, dragging floats
alt = true               # Alt+Shift+block key, Alt+1…9, Alt+Shift+W/X, Alt+`
remember = true          # each project's last layout comes back
narrow = 110             # below this many columns the strips float; 0 never
start_layout = "focus"   # where no layout is remembered; none by default
# defaults = false       # this config alone, without the default config
border = "single"        # single | double | heavy | simple
active = "green"         # terminal colour names: the terminal's own theme
inactive = "brightblack"
menu_border = "rounded"

[[block]]
name = "lazygit"
cmd = "lazygit"
key = "l"
place = "modal"          # right | left | top | bottom | float | modal
width = "80%"
height = "80%"
```

| Block setting | Means | Default |
|---|---|---|
| `name` | how commands and layouts name it | required |
| `cmd` | the program, run by `sh` in the agent's folder | required |
| `float_cmd` | runs instead of `cmd` while the block floats | `cmd` |
| `title` | the title in its border | `name` |
| `key` | its key in the menu: a letter, not `x m s c` | none |
| `place` | where it shows | `right` |
| `event_place` | where an event shows it instead, `float` say | `place` |
| `size` | its strip's width (`left`, `right`) or height: cells or `"35%"` | `"35%"` |
| `share` | its part of a strip it shares; shares are normalised | `"50%"` |
| `width`, `height` | a floating or modal box, borders included | `"50%"`, `"40%"` |
| `anchor` | a floating box's corner: `top-right`, `bottom-right`, `bottom-left`, `top-left`, `centre` | `top-right` |
| `margin_x`, `margin_y` | cells kept clear from the window's edges | `1`, `1` |
| `show` | events it shows on by itself (see [Events](#events)) | none |
| `order` | its place in a strip it shares: lower first | `100` |
| `enabled` | in your config: `false` takes a plugin's block out | `true` |

In `cmd`: `{cwd}` the agent's folder, `{main}` its pane, `{agent}` which agent
it is (`claude-code`, `codex`, `antigravity`, or the name `run` gave it),
`{origin}` `event` or `key`, `{root}` the folder of the plugin that brought
the block, and any value an adapter or a command handed over with `--set`
(`{log}`, say). Values are quoted for the shell.

Colours are terminal colour names (`green`, `brightblack`, `colour111`), so the
borders take the terminal's theme. tmux panes have no rounded corners; menus do.

## How the parts fit

- `cli/tmux-workspace` does everything in tmux. It marks the agent's pane
  (`@ws-main`) and each block's pane (`@ws-block`), and `bind` sets
  `@ws-cli` on the server.
- An adapter tells the workspace about the agent: `attach`, events, `detach`
  ([docs/adapters.md](docs/adapters.md)). The Claude Code one is this
  plugin's mod, in `adapters/claude-code`; it also answers `/ws`. `run` is
  the one for any other CLI.
- Blocks come from plugins ([docs/plugins.md](docs/plugins.md)): the ones
  `plugin add` keeps in the registry, and the config's `[[plugin]]`s. The
  config goes over them.
- A plugin that is also a Claude Code plugin, git-map say, may look for
  `@ws-cli` in its mod. When it is set, git-map adds its plugin with
  `plugin add`, reports git as `git.change` and opens no floating window of
  its own.
- `event` and `set` are written down per tmux server; `watch` follows them.

## Undo

- `./install.sh --undo` (or `tmux-workspace setup --undo`) puts back what
  `install.sh` did: the link, the line in tmux's config, the adapters.
- `tmux-workspace unbind` puts back the key, tmux's own mouse bindings and
  every option `bind` changed (it keeps them in `@ws-saved-*` and
  `@ws-before-*`); remove the `run-shell` line if you added one.
- `/plugin uninstall tmux-workspace`: git-map goes back to its own floating
  windows.
- `tmux-workspace plugin remove <name>` takes a plugin out of the registry.
- Saved layouts, the registry (`plugins.json`) and the events are in
  `~/.local/state/tmux-workspace`, the config in `~/.config/tmux-workspace`.

## Develop

How to run the tests: the [README](../README.md#develop).
