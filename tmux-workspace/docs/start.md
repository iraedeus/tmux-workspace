# Start

From nothing to blocks around your agent, for each agent. tmux-workspace
needs tmux 3.8 or newer and Node.js 22.6 or newer; it brings no block of its
own, so the last step of each is a plugin.

## Get it

### With Claude Code

At a Claude Code prompt:

```
/plugin marketplace add iraedeus/tmux-workspace
/plugin install tmux-workspace@tmux-workspace
/plugin marketplace add iraedeus/claude-mods
/plugin install git-map@claude-mods
/plugin install agents-status@claude-mods
```

Start Claude Code inside tmux. The workspace binds as the session starts, and
git-map and agents-status, example plugins from
[claude-mods](https://github.com/iraedeus/claude-mods), add their blocks to it.

### From a clone

For Codex, Antigravity, any other agent, or Claude Code with the keys from the
start of tmux:

```text
git clone https://github.com/iraedeus/tmux-workspace.git ~/Projects/tmux-workspace
cd ~/Projects/tmux-workspace
```

```sh
./install.sh
```

It checks tmux and Node, then asks before each step: a link to the command in
`~/.local/bin`, the line that binds the workspace whenever tmux starts,
starting the agents it finds from a terminal on the workspace's own tmux
server (below), and the adapter of each agent it finds (Codex, agy). `./install.sh --yes` says yes
to all; `./install.sh --undo` puts back exactly what it did. To update:
`git pull`.

Then plugins: the examples from [claude-mods](https://github.com/iraedeus/claude-mods), cloned beside it.

```text
git clone https://github.com/iraedeus/claude-mods.git ~/Projects/claude-mods
```

```sh
tmux-workspace plugin add ~/Projects/claude-mods/git-map
tmux-workspace plugin add ~/Projects/claude-mods/agents-status
```

### Agents from a terminal

Say yes to that question and `claude`, `codex` or `agy` typed in a terminal
starts in a session of its own on the workspace's tmux server (socket
`tmux-workspace`), with tmux kept out of sight: it looks as it does without
tmux, and every agent shares the one server, so the workspace and
agents-status see them all. `install.sh` writes the functions to
`~/.config/tmux-workspace/shell.sh` and a line that sources it to `~/.zshrc`
or `~/.bashrc`; open a new terminal after it. Inside tmux, or for what is no
session (`codex exec`, `claude -p`), the agent runs as it is. Any agent the
same way, by hand: `tmux-workspace launch aider --model sonnet`. Closing the
terminal ends the agent and its session, the layout remembered; nothing is
left running out of sight.

## See that it works

```sh
tmux-workspace doctor
```

Each line is ✓, `!` (works, but look) or ✗ (does not), with what to do under
it. What each one means: [troubleshooting.md](troubleshooting.md).

## Your agent

### Claude Code

Start it inside tmux. `prefix W` (`Ctrl+B`, then `Shift+W`) opens the menu;
`g` shows git-map and `j` agents-status's list; `/ws` at the prompt opens the
menu too.

### Codex

If `install.sh` did not add the hooks:

```sh
tmux-workspace adapter install codex
```

Start `codex` inside tmux and open `/hooks`: trust the six tmux-workspace
hooks, then start Codex again. If `/hooks` does not list them, Codex's app
server still has the hooks it read when it started: `codex app-server daemon
restart` (it ends the Codex sessions open now), then start Codex again.

Codex starts its session with your first message, not when its window
opens: the pane is attached once you send one. Then git it runs shows in
git-map, the end of its turn is `turn.end`, and its end hides the blocks.
`doctor` says when its hooks last ran.

### Antigravity

If `install.sh` did not add the entry:

```sh
tmux-workspace adapter install antigravity
```

Start `agy` inside tmux; `/hooks` in agy lists the entry. It attaches its
pane, sends `git.change` and `turn.end`, and once agy ends the blocks hide.

### Any other CLI

```text
tmux-workspace run -- gemini
tmux-workspace run --agent aider -- aider --model sonnet
```

`run` starts the agent in this pane with the workspace around it (outside
tmux, in a new tmux session): it attaches the pane, sends `git.change` when
the repository changes, and detaches when the agent ends. What goes on inside
the agent needs an adapter of its own: [adapters.md](adapters.md).

## Several agents

With agents-status, each agent's border says which other agents work (◐) or
wait for you (●), and `j` lists them all; `⏎` goes to one. To start another
agent on a branch of its own, in a git worktree beside the repository:

```text
tmux-workspace spawn feat-x
```

or `n` in that list. `tmux-workspace spawn feat-x --done` takes the worktree
away once its work is committed.

## Next

- The keys, the mouse, layouts, events and every setting: the
  [README](../README.md).
- Your own block: [plugins.md](plugins.md#writing-one).
- Your own agent's adapter: [adapters.md](adapters.md#writing-one).
