# tmux-workspace

Blocks around Claude Code in tmux. A block is any program in a tmux pane: a
split beside Claude Code, a floating window or a modal one over everything.
Which blocks there are, where they go, their keys and when they show by
themselves is one config file. git-map and bg-log come as blocks; lazygit,
btop or `watch pytest` are one `[[block]]` each.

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
- Claude Code run inside tmux, for the mod; the command works without it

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

## Keys

`prefix W` opens the menu; each item has its key.

| Key | Does |
|---|---|
| `g`, `b`, … | show or hide that block (the keys are in the config) |
| `x` | float the active pane, or dock a floating one where its block belongs |
| `m` | move a floating pane to the next corner; swap a tiled one with the next pane |
| `s` | save which blocks are shown and where |
| `r` | restore what `s` saved |

tmux's own keys work on the panes as usual: `prefix` and an arrow to move between
them, the mouse to focus, drag a border or move a floating pane, and in tmux 3.8
`prefix g` for moving and resizing floating panes.

From Claude Code's prompt: `/ws` opens the menu, `/ws git-map` shows or hides a
block, `/ws save`, `/ws restore`, `/ws list`.

## Config

`tmux-workspace init` copies the default to `~/.config/tmux-workspace/config.toml`
(or `$TMUX_WORKSPACE_CONFIG`). After a change, `tmux-workspace check` reads it and
`tmux-workspace bind` applies it.

```toml
[workspace]
key = "W"                # prefix W opens the menu
titles = true            # each pane's title in its top border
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
| `cmd` | the program, run by `sh` in Claude Code's folder | required |
| `title` | the title in its border | `name` |
| `key` | its key in the menu; not `x m s r q` | none |
| `place` | where it shows | `right` |
| `size` | a split's width or height: cells or `"35%"` | `"35%"` |
| `width`, `height` | a floating or modal box, borders included | `"50%"`, `"40%"` |
| `anchor` | a floating box's corner: `top-right`, `bottom-right`, `bottom-left`, `top-left`, `centre` | `top-right` |
| `margin_x`, `margin_y` | cells kept clear from the window's edges | `1`, `1` |
| `show` | events it shows on by itself: `task` (Claude started a background command), `git` (Claude ran git) | none |

In `cmd`: `{cwd}` Claude Code's folder, `{main}` its pane, `{origin}` `event` or
`key`, `{blocks}` the folder of the bundled blocks, and any value a mod hands
over (bg-log hands over `{state}`). Values are quoted for the shell.

Colours are terminal colour names (`green`, `brightblack`, `colour111`), so the
borders take the terminal's theme. tmux panes have no rounded corners; menus do.

## How the parts fit

- `cli/tmux-workspace` does everything in tmux. It marks Claude Code's pane
  (`@ws-main`) and each block's pane (`@ws-block`), and `bind` sets
  `@ws-cli` on the server.
- The mod runs `attach` when a session starts in tmux (mark the pane, bind),
  `detach` when it ends (hide its blocks), and answers `/ws`.
- bg-log and git-map look for `@ws-cli`. When it is set, bg-log reports a
  background command as the `task` event and git-map reports git as `git`,
  and neither opens its own floating window.

## Undo

- `tmux-workspace unbind` puts back the key and every option `bind` changed
  (it keeps their old values in `@ws-saved-*`); remove the `run-shell` line if
  you added one.
- `/plugin uninstall tmux-workspace`: git-map and bg-log go back to their own
  floating windows.
- Layouts are in `~/.local/state/tmux-workspace/layouts`, the config in
  `~/.config/tmux-workspace`.

## Develop

```
npm test                       # the command: unit tests and a real tmux on its own socket
claude plugin test .           # the mod
claude plugin validate .
```

The tests never touch your tmux server: they start one on a socket of their own.
