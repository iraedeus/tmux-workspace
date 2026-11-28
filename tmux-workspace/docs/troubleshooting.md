# Troubleshooting

`tmux-workspace doctor` says what works and what does not. Each section here
is one of its lines that is not ✓: why it is so, and what to do. Run `doctor`
inside tmux, so it checks the binding too.

## tmux

**✗ tmux: not found**, **✗ tmux 3.x: the workspace needs 3.8 or newer.**
Floating and modal panes, `break-pane -W` and titles in borders came with
tmux 3.8. Install it (from your system's packages, or from the release
tarball), then restart the tmux server: a server keeps the version it started
with, so `tmux kill-server`, or the server started by the `claude` wrapper.

## Node

**✗ Node v: tmux-workspace needs 22.6 or newer.** tmux-workspace runs its
TypeScript with Node's own `--experimental-strip-types`, which came with
22.6. Install a newer Node.

## The server

**! no tmux server to look at.** `doctor` ran outside tmux, or no server is
running. Run it inside the tmux you work in.

**! the workspace is not bound on …** The keys, the look and `@ws-cli` are
not on this server yet. An agent with its adapter binds it as it starts
(Claude Code with the plugin, Codex and agy with their hooks, any CLI through
`run`); to have it from the start of tmux, `./install.sh` adds a line to your
tmux config, or bind by hand:

```sh
tmux-workspace bind
```

**! bound on … from another copy: …** Two copies of tmux-workspace are on
this machine, usually Claude Code's (in `~/.claude/plugins/cache/`) and a
clone, and the server is bound to the other one. Bind the one you mean:
`tmux-workspace bind` from it. After `/plugin update` in Claude Code the next
session binds the new one.

## The config and the plugins

**✗ config: …** Your config does not read: the message names the file and
the key. `tmux-workspace check` says the same; fix the key and
`tmux-workspace bind`.

**! left out: …** Something that does not stop the workspace was passed
over:

- `plugin "x" (…/workspace.toml): …` or `…: no workspace.toml` — a plugin's
  manifest does not read, or its folder is gone (a plugin added from a folder
  you since removed). Fix it, or `tmux-workspace plugin remove x`.
- `block "x" is plugin "y"'s already` — two plugins bring a block of one
  name; the second is left out. Remove one.
- `block "x": key "k" is block "y"'s` — two blocks want one key; the one
  your config (or a later layer) gave keeps it. Give the other a key of its
  own in your config.
- `[[layout]] "l": no block "x" (its plugin is not there)` — a layout names
  a block no plugin brings. Add the plugin, or take the name out of the
  layout.

**! no plugins: no block comes with tmux-workspace.** Nothing is wrong:
tmux-workspace brings no block. Add plugins:

```sh
tmux-workspace plugin add ~/Projects/claude-mods/git-map
```

(a clone of [claude-mods](https://github.com/iraedeus/claude-mods)), or install them in Claude Code
(`/plugin install git-map@claude-mods`, from the `iraedeus/claude-mods` marketplace), whose
mods add them when a session starts.

## The agents' versions

**! Codex 0.180.0: tmux-workspace is checked with 0.172.0, and may not
follow all it does.** (or `Claude Code`, `Antigravity`) The agent is at a
version whose first two numbers differ from the one tmux-workspace was last
checked with. It may well work: agents add hooks and change what they send,
and tmux-workspace follows them in its releases. If something does not work,
open an [issue](https://github.com/iraedeus/tmux-workspace/issues) with this line and the hook log's last lines. A different last
number says nothing.

## Claude Code

**! Claude Code: the tmux-workspace plugin is not installed.** Claude Code is
on PATH but has no tmux-workspace: at a Claude Code prompt,
`/plugin install tmux-workspace@tmux-workspace`.

**! Claude Code: tmux-workspace v installed, this copy is w.** Claude Code
runs an older copy from its cache: `/plugin update tmux-workspace@tmux-workspace`,
then a new session.

Claude Code keeps a copy of tmux-workspace in its cache for each version
number. A copy taken from GitHub between releases has the same number as
the one cached, so `doctor` cannot tell them apart: to run the new one,
`/plugin uninstall tmux-workspace@tmux-workspace`, then
`/plugin install tmux-workspace@tmux-workspace`.

## Codex and Antigravity

The same lines come for both, as `Codex:` or `Antigravity:`.

**! …: the adapter is not installed.** The agent is here but its hooks are
not:

```sh
tmux-workspace adapter install codex
tmux-workspace adapter install antigravity
```

**! …: its hooks run …, not this copy's.** The hooks were added by another
copy of tmux-workspace, one you moved or removed, say. Add them again from
this one (the command above); Codex then wants them trusted again in
`/hooks`.

**! …: no hook has run yet.** The hooks are there but the agent has not
called them. Start the agent inside tmux and send it a message: Codex starts
its session, and runs SessionStart, with the first message, not when its
window opens. Codex runs no hook it has not been told to trust: open `/hooks`
in Codex and trust the six tmux-workspace ones.

**! …: hooks ran (…) but never SessionStart, so no pane was attached.** Some
hooks run, the start does not. For Codex this is what a window opened and
closed with no message leaves: it runs SessionEnd as it closes, and
SessionStart only with the first message. Send it one. If the start still
does not come, the start hook is not trusted or Codex's app server has the
hooks it read when it started: open `/hooks` and trust them; if `/hooks` does
not list them, `codex app-server daemon restart` (it ends the Codex sessions
open now), then start Codex again.

**! …: the last start failed: …** The hook ran and tmux said no: the message
is tmux's. `no server running` means the agent was started outside the tmux
the workspace is on.

**! …: the last start found no tmux pane.** The agent was started outside
tmux, or its pane could not be told from the others (two of the same agent
in one folder, started at once). Start it in its own tmux pane.

Each hook call leaves a line in
`~/.local/state/tmux-workspace/codex/hook.log` (or `antigravity/hook.log`):
what came, the pane and how it was found, what was done, and any error.
