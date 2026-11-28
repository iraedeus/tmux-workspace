# tmux-workspace

Blocks around a coding agent in tmux: any program in a split, a floating or a
modal pane, with keys, a menu, the mouse and layouts. The workspace brings no
block of its own: blocks come from plugins, folders with a `workspace.toml`,
and your config places them. Adapters
follow Claude Code, Codex, Antigravity, or any CLI run through `run`.

| Folder | What |
|---|---|
| [`tmux-workspace/`](tmux-workspace/README.md) | the workspace: the command, the config, the adapters; no blocks |
| [`git-map/`](git-map/README.md) | a plugin: the git graph, or a floating window of its own without the workspace |
| [`agents-map/`](agents-map/README.md) | a plugin: the works planned in `.agents`, their stages and subtasks |
| [`agents-status/`](agents-status/README.md) | a plugin: the agents on the tmux server, a word in each agent's border and a list to go to one |

How to write a plugin: [tmux-workspace/docs/plugins.md](tmux-workspace/docs/plugins.md).

## Install

In Claude Code, at a prompt:

```
/plugin marketplace add iraedeus/tmux-workspace
/plugin install tmux-workspace@claude-mods
/plugin install git-map@claude-mods      # its block adds itself to the workspace
/plugin install agents-map@claude-mods
/plugin install agents-status@claude-mods
```

From a clone, for any agent:

```text
git clone git@github.com:iraedeus/tmux-workspace.git ~/Projects/claude-mods
cd ~/Projects/claude-mods && ./install.sh
```

`install.sh` asks before each step and `./install.sh --undo` puts back what
it did. Then `tmux-workspace doctor` says what works. Step by step, per
agent: [tmux-workspace/docs/start.md](tmux-workspace/docs/start.md); when
something does not work: [tmux-workspace/docs/troubleshooting.md](tmux-workspace/docs/troubleshooting.md).
What changed in each version: [CHANGELOG.md](CHANGELOG.md).

## Develop

```
cd tmux-workspace && npm test   # unit tests and a real tmux on its own socket
cd agents-map && npm test       # the same for agents-map's block
cd agents-status && npm test    # agents-status with the workspace, on a real tmux
claude plugin test .            # the mods, with Claude Code
claude plugin validate .
```

Needs tmux 3.8 or newer and Node.js 22.6 or newer.
