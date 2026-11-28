# tmux-workspace

Blocks around a coding agent in tmux; today the agent is Claude Code. A block
is any program in a tmux pane: a split beside the agent, a floating window or a
modal one over everything.
A block comes from a plugin, a folder with a `workspace.toml`; where blocks
go, their keys and when they show by themselves is your config, over the
plugins'. The plan and agents-map come with it, git-map and bg-log are plugins
of their own; lazygit, btop or `watch pytest` are one `[[block]]` each.

```
── ✳ Claude Code ──────────────────────────────────┬── git-map ─────────────────────
 ❯ Run the tests in the background                 │ ● 241d3c4 fix: matcher hook  [main]*
                                                   │ ○ 7e0c172 Merge #75
 ● Bash(poetry run pytest -q)                      │ ├─╮
   └ Running in the background                     │ │ ○ d371cfd feat: export matchers
                        ┌── bg-log ─────────────────────────────┐
                        │ ✓ Run tests  ⠏ pytest -q              │
                        │ ........................... [ 93%]    │
                        └───────────────────────────────────────┘
```

## What it needs

- tmux 3.8 or newer: floating and modal panes, `break-pane -W`, titles in borders
- Node.js 22.6 or newer on `PATH`
- Claude Code run inside tmux, for the mod; other agents through `run`

## Install

The mod binds the workspace when a Claude Code session starts in tmux. At the
prompt of a Claude Code session, with the `claude-mods` marketplace added:

```
/plugin install tmux-workspace@claude-mods
```

Without Claude Code, or to have the keys from the start of tmux, add one line to
your tmux config:

```
run-shell "~/Projects/claude-mods/tmux-workspace/cli/tmux-workspace bind"
```

git-map and bg-log, installed in Claude Code the same way, add their blocks to
the workspace when a session starts. Without Claude Code, add them by hand
once ([docs/plugins.md](docs/plugins.md)):

```sh
tmux-workspace plugin add ~/Projects/claude-mods/git-map
tmux-workspace plugin add ~/Projects/claude-mods/bg-log
```

## Other agents

Any agent's CLI gets the workspace by running through `run`, in tmux or
outside it (then in a new tmux session):

```sh
tmux-workspace run -- codex
tmux-workspace run --agent gemini -- npx @google/gemini-cli
```

It attaches the pane, sends `git.change` when the repository changes and
detaches when the agent ends. What goes on inside the agent (its plan, its
background commands) needs an adapter that follows it; Claude Code's is this
plugin's mod. How to write one: [docs/adapters.md](docs/adapters.md).

Codex has one, as hooks in its own `hooks.json`:

```sh
tmux-workspace adapter install codex   # then trust them in Codex: /hooks
```

Then Codex started in tmux, plain `codex`, attaches its pane, sends
`git.change` and `turn.end`, and fills the plan block from its `update_plan`.

Antigravity CLI (`agy`) has one too, an entry in its `~/.gemini/config/hooks.json`:

```sh
tmux-workspace adapter install antigravity
```

agy started in tmux attaches its pane, sends `git.change` and `turn.end`, and
detaches once it ends.

## Keys and mouse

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
| `s` | save the layout under a name |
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
block, `/ws layout side` switches layouts, `/ws layouts`, `/ws save`,
`/ws restore`, `/ws list`.

## Strips and floating views

Blocks with the same `place` share one strip: with git-map and bg-log both on
`right`, they stack in one column on the right, in the order of the config,
each taking its `share` of the column. Floating a block takes it out of its
strip; docking puts it back.

A block may look different while it floats: `float_cmd` runs instead of `cmd`
then. git-map's floating view is its mini-map, branches and hashes without
the subjects; docked, it is the full graph again.

## The plan block

The agent's plan as a checklist: done, in progress (in its present tense:
"Writing the parser") and to do, with the count done at the top. The Claude Code
mod follows Claude's task tools (TodoWrite, TaskCreate, TaskUpdate, TaskList) into
a file per session. A new plan pops the block up floating at the top right;
later updates redraw it without reopening it once you closed it. `p` shows it
in the right strip, between git-map and bg-log.

## The agents-map block

The works planned in the repository's `.agents`, as the `stage-pipeline`
skills keep them: the general plan's stages, a level a row, and the subtasks
of one stage, layer by layer. ✓ done, ● in progress, ◌ ready (all it depends
on is done), ○ waiting, ✗ cancelled; a stage or subtask that is done shows its
commit. An edge is drawn only where no other path already gives it.

`a` shows it in a strip on the left: each layer of the stage under its
heading (its title from the plan, done of all), its subtasks a row each on a
guide, parallel ones bracketed. ↑↓ walk the graph the cursor is in; → goes
into the subtasks of the stage on the cursor, ← back to the stages. `enter`
shows the plan rendered in Typora (or `$AGENTS_MAP_VIEWER`, given the file),
`e` edits it at the node's line in `$EDITOR` in a popup, `s` shows the spec
of the subtask's layer, `f` floats the block (both graphs across, ←→ the
subtasks, ↑↓ the stages) or docks it, `w` picks another work, `q` closes it.
The cursor is bold and underlined, with no background, so it reads in any
theme. With the mouse, a click puts the cursor on a stage or a subtask (or a
work in the list), a double click shows its plan as `enter` does (or pins the
work), and the wheel walks as ↑↓; the block takes the mouse, so tmux does not
copy the word under a double click.

Started by hand, outside the config, it floats and docks itself: `f` opens a
floating pane in the middle, which its borders resize, and docks back into a
split beside the agent:

```sh
tmux split-window -h -l 46 "$PLUGIN/plugins/agents-map/agents --cwd $PWD --pane $TMUX_PANE"
```

It shows the work you pinned with `w`, else the one the agent last opened a
plan of (the Claude Code adapter hands it over as `work`, see
[docs/formats.md](docs/formats.md)), else the one the branch names, else the
one whose plans changed last. It reads the format of the skills
(`**Статус:**`, `**Зависит:**`, `**Слой N:**`) and the plans written before it.

## Narrow windows

Below `[workspace].narrow` columns (110 by default, 0 never) the strips float,
one block per corner, so they don't squeeze the agent; once the window is
wide again they dock back.

## Layouts

A `[[layout]]` names the blocks to show; switching to it shows them at their
places and hides the others. The menu's `1` to `9` are the config's layouts,
then the ones saved with `s` (or `tmux-workspace save <name>`), which keep
where each block was, floating ones included.

Each project remembers its layout (`[workspace].remember`): a session leaves
it when it ends, and the next session started in that repository opens with
it. Where nothing is remembered, `[workspace].start_layout` is the start.

```toml
[[layout]]
name = "focus"
blocks = []

[[layout]]
name = "side"
blocks = ["git-map", "bg-log"]
```

## Events

Something that happened, by name: `tmux-workspace event <name>` shows every
block whose `show` lists it, at its `event_place`. The bundled mods send:

| Event | When | Sent by |
|---|---|---|
| `task.start` | the agent started a background command | bg-log |
| `git.change` | git changed: the agent ran git | git-map |
| `plan.new` | the agent made a new plan | the Claude Code and Codex adapters |
| `turn.end` | the agent ended its turn: your move | the Codex and Antigravity adapters |

Any other name is an event too: lowercase words joined by dots, as
`build.failed`. A plugin or a script sends it the same way, and a block lists
it in `show`. The first names, `task`, `git` and `plan`, still work.

```sh
tmux-workspace event build.failed --set log=/tmp/build.log   # {log} in the block's cmd
```

The plan block and bg-log read files any adapter can write: their formats,
versioned, are in [docs/formats.md](docs/formats.md).

## Config

Your config, `~/.config/tmux-workspace/config.toml` (or `$TMUX_WORKSPACE_CONFIG`),
goes over the plugins' blocks and the default config, so it names only what it
changes: a `[[block]]` with a block's name changes the fields it names,
`enabled = false` takes the block out, a new name is a block of your own.
`tmux-workspace init` writes a short one of examples. After a change,
`tmux-workspace check` reads it and says what was left out, and
`tmux-workspace bind` applies it. How plugins bring blocks:
[docs/plugins.md](docs/plugins.md).

```toml
[workspace]
key = "W"                # prefix W opens the menu
titles = true            # each pane's title in its top border
mouse = true             # buttons in the titles, double and right click, dragging floats
alt = true               # Alt+Shift+block key, Alt+1…9, Alt+Shift+W/X, Alt+`
remember = true          # each project's last layout comes back
narrow = 110             # below this many columns the strips float; 0 never
start_layout = "git"     # where no layout is remembered
# defaults = false       # this config alone: no default config, no bundled plugins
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

bg-log by default: its key and the layouts put it in the right strip; a
background command the agent starts pops it up floating at the bottom right, and
it closes 8 seconds after the last command ends while it still floats. Dock it
with `x` to keep it. Opened before the session's first command, it picks the
commands up once they start.

In `cmd`: `{cwd}` the agent's folder, `{main}` its pane, `{agent}` which agent
it is (`claude-code`, `codex`), `{origin}` `event` or `key`, `{root}` the
folder of the plugin that brought the block, and any value a mod hands over
(bg-log hands over `{state}`). Values are quoted for the shell. `{blocks}` is
the folder older configs named (`{blocks}/plan` and `{blocks}/agents` still
run).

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
- Blocks come from plugins ([docs/plugins.md](docs/plugins.md)): the bundled
  `plugins/plan` and `plugins/agents-map`, the ones `plugin add` keeps in the
  registry, and the config's `[[plugin]]`s. The config goes over them.
- bg-log and git-map look for `@ws-cli`. When it is set, their mods add their
  plugins with `plugin add`, bg-log reports a background command as the
  `task.start` event and git-map reports git as `git.change`, and neither
  opens its own floating window.
- `event` and `set` are written down per tmux server; `watch` follows them, and
  so does the plan block.

## Undo

- `tmux-workspace unbind` puts back the key, tmux's own mouse bindings and
  every option `bind` changed (it keeps them in `@ws-saved-*` and
  `@ws-before-*`); remove the `run-shell` line if you added one.
- `/plugin uninstall tmux-workspace`: git-map and bg-log go back to their own
  floating windows.
- `tmux-workspace plugin remove <name>` takes a plugin out of the registry.
- Saved layouts, the registry (`plugins.json`) and the events are in
  `~/.local/state/tmux-workspace`, the config in `~/.config/tmux-workspace`.

## Develop

```
npm test                       # the command: unit tests and a real tmux on its own socket
claude plugin test .           # the mod
claude plugin validate .
```

The tests never touch your tmux server: they start one on a socket of their own.
