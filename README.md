# tmux-workspace

Blocks around a coding agent in tmux: any program in a split, a floating or a
modal pane, with keys, a menu, the mouse and layouts. The workspace brings no
block of its own: blocks come from plugins, folders with a `workspace.toml`,
and your config places them. Adapters
follow Claude Code, Codex, Antigravity, or any CLI run through `run`.

The workspace is in [`tmux-workspace/`](tmux-workspace/README.md): the command,
the config, the adapters. How to write a plugin:
[tmux-workspace/docs/plugins.md](tmux-workspace/docs/plugins.md). Plugins to
start from, the ones I use myself: [claude-mods](https://github.com/iraedeus/claude-mods), with git-map (the git
graph) and agents-status (the agents on the tmux server, a word in each
agent's border). They are examples, not part of tmux-workspace's releases.

## Install

In Claude Code, at a prompt:

```
/plugin marketplace add iraedeus/tmux-workspace
/plugin install tmux-workspace@tmux-workspace
```

Then plugins: the examples in [claude-mods](https://github.com/iraedeus/claude-mods#install), or a block of
your own in your config.

From a clone, for any agent:

```text
git clone git@github.com:iraedeus/tmux-workspace.git ~/Projects/tmux-workspace
cd ~/Projects/tmux-workspace && ./install.sh
```

`install.sh` asks before each step and `./install.sh --undo` puts back what
it did. Then `tmux-workspace doctor` says what works. Step by step, per
agent: [tmux-workspace/docs/start.md](tmux-workspace/docs/start.md); when
something does not work: [tmux-workspace/docs/troubleshooting.md](tmux-workspace/docs/troubleshooting.md).
What changed in each version: [CHANGELOG.md](CHANGELOG.md).

## Develop

```
cd tmux-workspace && npm test   # unit tests and a real tmux on its own socket
claude plugin test tmux-workspace   # the Claude Code adapter, with Claude Code
claude plugin validate .
```

Needs tmux 3.8 or newer and Node.js 22.6 or newer.
