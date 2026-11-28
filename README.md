# tmux-workspace

Blocks around a coding agent in tmux: any program in a split, a floating or a
modal pane, with keys, a menu, the mouse and layouts. Blocks come from
plugins, folders with a `workspace.toml`; your config places them. Adapters
follow Claude Code, Codex, Antigravity, or any CLI run through `run`.

| Folder | What |
|---|---|
| [`tmux-workspace/`](tmux-workspace/README.md) | the workspace: the command, the config, the adapters, the plan and agents-map plugins |
| [`git-map/`](git-map/README.md) | a git graph: a workspace plugin, or a floating window of its own |
| [`bg-log/`](bg-log/) | the output of Claude's background commands: a workspace plugin, or a window of its own |

How to write a plugin: [tmux-workspace/docs/plugins.md](tmux-workspace/docs/plugins.md).

## Install in Claude Code

```
/plugin marketplace add iraedeus/tmux-workspace
/plugin install tmux-workspace@claude-mods
/plugin install git-map@claude-mods      # its block adds itself to the workspace
/plugin install bg-log@claude-mods
```

Without Claude Code, see [tmux-workspace/README.md](tmux-workspace/README.md#install).

## Develop

```
cd tmux-workspace && npm test   # unit tests and a real tmux on its own socket
claude plugin test .            # the mods, with Claude Code
claude plugin validate .
```

Needs tmux 3.8 or newer and Node.js 22.6 or newer.
