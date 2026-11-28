# tmux-workspace

Blocks around a coding agent in tmux. A block is any program in a tmux pane:
a split beside the agent, a floating window, or a modal one over everything,
with keys, a menu, the mouse and layouts. It follows Claude Code, Codex and
Antigravity (`agy`) through their hooks, and any other CLI through `run`.

![Claude Code in tmux commits on a branch; git-map on the right follows it; the menu shows a block, agents-status lists the agents](assets/demo.gif)

Here Claude Code commits on a new branch and git-map, on the right, draws it
at once; agents-status puts the other agents in the agent's border (Codex
works ◐, agy waits for you ●) and lists them all on `j`; `prefix W` opens the
menu, and `t` shows [the first block](#your-first-block) below. Both are
plugins: tmux-workspace brings no block of its own. Your config places the
plugins' blocks, and any program is a block in one `[[block]]`.

## Alpha

This is an alpha. What works: the three agents and `run`, the blocks, the
menu, layouts, `spawn` and `launch`, and plugins written to plugin API 1
([what a plugin may rely on](tmux-workspace/docs/plugins.md#what-a-plugin-may-rely-on)).
What may change before 1.0: the config's keys, the commands and their
output, how things look. Plugin API 1 does not change: a later API comes with
a new number, and tmux-workspace says when a plugin needs another.

The agents change often, and their hooks with them. tmux-workspace is
checked with the versions in [the live checks](tmux-workspace/test/live-checks.md),
and `tmux-workspace doctor` says when yours is another. When something does
not work, open an [issue](https://github.com/iraedeus/tmux-workspace/issues)
with what `doctor` says and, for Codex or agy, the last lines of
`~/.local/state/tmux-workspace/codex/hook.log` (or `antigravity/hook.log`).

## What it needs

- **tmux 3.8 or newer:** floating and modal panes, `break-pane -W` and titles
  in borders came with it. `tmux -V` says which you have. If your system's
  packages are older, build it from the
  [release tarball](https://github.com/tmux/tmux/releases): it needs
  libevent and ncurses with their headers, then
  `./configure && make && sudo make install`. A running tmux server keeps
  the version it started with: start a new one after.
- **Node.js 22.6 or newer** on `PATH`. Nothing else to install:
  tmux-workspace has no dependencies.
- Checked on Linux. Codex's and agy's adapters find the agent's pane through
  `/proc` when the hook has no `$TMUX_PANE`; without `/proc` they find it
  less often.

## Install

In Claude Code, at a prompt:

```
/plugin marketplace add iraedeus/tmux-workspace
/plugin install tmux-workspace@tmux-workspace
```

Then start Claude Code inside tmux: the workspace binds as the session starts.

From a clone, for Codex, agy, any other agent, or Claude Code with the keys
from the start of tmux:

```text
git clone https://github.com/iraedeus/tmux-workspace.git ~/Projects/tmux-workspace
cd ~/Projects/tmux-workspace
```

```sh
./install.sh
```

It asks before each step: a link to the command in `~/.local/bin`, a line in
your tmux config, starting agents from a terminal on the workspace's own tmux
server, and the adapter of each agent it finds. `./install.sh --undo` puts
back what it did. Step by step, per agent: [start.md](tmux-workspace/docs/start.md).

Then see what works:

```sh
tmux-workspace doctor
```

Each line is ✓, `!` (works, but look) or ✗ (does not), with what to do; what
each one means: [troubleshooting.md](tmux-workspace/docs/troubleshooting.md).

## Your first block

A block is a program and where it goes. Write yourself a config:

```sh
tmux-workspace init
```

and add a block to it, `~/.config/tmux-workspace/config.toml`:

```toml
[[block]]
name = "status"
cmd = "watch -n 2 git status --short"
key = "t"
```

Apply it, inside tmux:

```sh
tmux-workspace bind
```

In the agent's pane, `prefix W` (`Ctrl+B`, then `Shift+W`) opens the menu,
and `t` shows the block on the right: the repository's changes, every two
seconds. `t` again hides it. On macOS, `watch` comes with `brew install watch`.
Any other program goes the same way: `cmd = "lazygit"` with
`place = "modal"`, or `cmd = "btop"`. Every setting:
[Config](tmux-workspace/README.md#config).

![The status block under git-map: a changed file and a new one](assets/first-block.png)

## Plugins

A plugin is a folder with a `workspace.toml`: it brings blocks, and hooks on
the agent's events ([plugins.md](tmux-workspace/docs/plugins.md)). The ones I
use myself are in [claude-mods](https://github.com/iraedeus/claude-mods):
git-map (the commit graph, as above) and agents-status (the agents on the tmux
server: a word in each agent's border, and `j` to list them and go to one).
They are examples to start from, not part of tmux-workspace's releases, with
no promise of keeping up with it.

![agents-status's list: each agent on the tmux server, how it stands and for how long](assets/agents.png)

```text
/plugin marketplace add iraedeus/claude-mods
/plugin install git-map@claude-mods
/plugin install agents-status@claude-mods
```

or from a clone: `tmux-workspace plugin add <folder>`
([start.md](tmux-workspace/docs/start.md#from-a-clone)).

## More

- Keys, the mouse, layouts, events, the config: [tmux-workspace/README.md](tmux-workspace/README.md).
- The agents' adapters, and writing one: [adapters.md](tmux-workspace/docs/adapters.md).
- What changed in each version: [CHANGELOG.md](CHANGELOG.md).

## Develop

```text
cd tmux-workspace && npm test        # unit tests and a real tmux on its own socket
claude plugin test tmux-workspace    # the Claude Code adapter, with Claude Code
claude plugin validate .
```

The tests never touch your tmux server: they start one on a socket of their
own.
