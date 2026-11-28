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

How to write a plugin: [tmux-workspace/docs/plugins.md](tmux-workspace/docs/plugins.md).

## Install in Claude Code

```
/plugin marketplace add iraedeus/tmux-workspace
/plugin install tmux-workspace@claude-mods
/plugin install git-map@claude-mods      # its block adds itself to the workspace
/plugin install agents-map@claude-mods
```

Without Claude Code, see [tmux-workspace/README.md](tmux-workspace/README.md#install).

## Develop

```
cd tmux-workspace && npm test   # unit tests and a real tmux on its own socket
cd agents-map && npm test       # the same for agents-map's block
claude plugin test .            # the mods, with Claude Code
claude plugin validate .
```

Needs tmux 3.8 or newer and Node.js 22.6 or newer.
