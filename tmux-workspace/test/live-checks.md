# Live checks

What the tests cannot check: the agents themselves, in a real tmux, by
hand. Go through it before a release and after a change to an adapter; it
takes about 15 minutes. Codex and agy are checked by hand: Codex takes no
input in a detached tmux session.

**Last passed:** 2026-11-28 (Claude Code 2.1.332, Codex 0.172.0, agy 1.5.19,
tmux 3.8), but for [#1](https://github.com/iraedeus/tmux-workspace/issues/1)
and [#2](https://github.com/iraedeus/tmux-workspace/issues/2), found on the way:
items 8 and 13 here.

## Before

- [ ] `tmux-workspace doctor`: no ✗; each agent's line ✓.
- [ ] At least one plugin with a block (git-map) and one with hooks
      (agents-status) added: `tmux-workspace plugin list`.
- [ ] Inside the tmux server you work on (`echo $TMUX`).

## Each agent

Go through this list once for Claude Code (`claude`), once for Codex
(`codex`), once for agy (`agy`). In each step, *blocks* are the blocks the
config shows for the project; *the border* is the agent pane's top border.

| # | Do | Then |
|---|---|---|
| 1 | Start the agent in a tmux pane | The blocks come up around it within 2 s; `prefix W` opens the menu |
| 2 | Send a message | agents-status: the pane shows ◐ while it works, nothing once the turn ends |
| 3 | Ask for something that needs a permission | agents-status: ● while it waits for you |
| 4 | Ask it to commit (any git command) | git-map shows the new commit |
| 5 | `/new` (Claude Code, Codex), `/clear` (Claude Code) | The blocks stay |
| 6 | `/resume` a conversation | The blocks stay |
| 7 | Hide a block, quit the agent | The blocks go; start it again in the same folder: the block stays hidden (the layout was remembered) |
| 8 | From a terminal outside tmux: `<agent>` (the function setup wrote), then quit it | It opens in a session of its own on the workspace's server, the blocks around it; once it quits, what it printed last (Claude Code's `claude --resume …`) is on the terminal |
| 9 | `<agent> --version` from a terminal outside tmux | It prints the version at once, no session |
| 10 | `tmux-workspace spawn try-x` in the agent's pane | A new window, a worktree `../<repo>.try-x`, the same agent in it with the blocks; `tmux-workspace spawn try-x --done` takes it away |
| 11 | Make the window narrow (under 110 columns, `[workspace].narrow`), then wide | The strips float into the corners, then dock back |
| 12 | Minimise the terminal window and bring it back | Nothing moves |
| 13 | Quit, make the terminal narrow, start the agent again (in tmux, and from a terminal) | The remembered blocks come up floating in the corners, not in strips |
| 14 | Float a block, make the terminal small, then big again | The block goes back to its corner, at its size |
| 15 | From a terminal outside tmux: `<agent>`, hide a block, close the terminal window; then again, but `prefix d` | Closed: `tmux -L tmux-workspace ls` lists its session no more, and started again in the same folder the block stays hidden. `prefix d`: the session is still listed, the agent in it |

Codex only:

| # | Do | Then |
|---|---|---|
| 16 | Quit Codex, `tmux kill-server`, start tmux again, `codex resume` the last session in a new pane | The blocks come up around the new pane, not elsewhere (`hook.log`: the start found the pane `by env` or `by tui`, not `by session` with an old pane) |

agy only:

| # | Do | Then |
|---|---|---|
| 17 | Send a message and time how long it takes to start the turn | No wait from the hooks (under a second, as without the workspace) |
| 18 | Quit agy | The blocks go within 2 s (agy tells no end: a waiter follows its process) |

## Afterwards

- [ ] `tmux-workspace doctor`: no ✗.
- [ ] `~/.local/state/tmux-workspace/codex/hook.log` and
      `antigravity/hook.log`: no `error:` in the lines of this run.
- [ ] Write the versions in **Last passed** above.
