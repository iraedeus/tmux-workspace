# tmux-workspace

Blocks around a coding agent in tmux: any program in a split, a floating or a
modal pane, placed by one config file, with keys, a menu, the mouse and
layouts. Today the agent is Claude Code; adapters for other harnesses are
on the way.

| Folder | What |
|---|---|
| [`tmux-workspace/`](tmux-workspace/README.md) | the workspace: the command, the config and the Claude Code mod |
| [`git-map/`](git-map/README.md) | a git graph, as a block or a floating window |
| [`bg-log/`](bg-log/) | the output of Claude's background commands |

## Install in Claude Code

```
/plugin marketplace add iraedeus/tmux-workspace
/plugin install tmux-workspace@claude-mods
```

Without Claude Code, see [tmux-workspace/README.md](tmux-workspace/README.md#install).

## Develop

```
cd tmux-workspace && npm test   # unit tests and a real tmux on its own socket
claude plugin test .            # the mods, with Claude Code
claude plugin validate .
```

Needs tmux 3.8 or newer and Node.js 22.6 or newer.
