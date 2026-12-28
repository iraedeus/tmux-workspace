# Changelog

tmux-workspace's versions. The example plugins, in
[claude-mods](https://github.com/iraedeus/claude-mods), keep their own.

## 0.6.1-alpha — 2026-12-28

Fixes to the alpha: a project's layout is kept as you left it, and an
agent whose terminal was closed no longer runs on out of sight.

Fixed:

- Saving a layout (the menu's `s`, or `save`) makes it the project's too:
  the next session started there opens with it. It only went into the menu,
  under its name, and the project kept the layout the last session ended
  with. With `[workspace].remember` off it goes into the menu alone, as
  before; the answer says where it went (`saved git-map (default, and for
  this project)`), and so do the menu's item and its prompt.
- A floating block goes back to its corner once the window is big again,
  at its block's size or the one `+` and `-` left it. tmux pushed it inside
  a window made smaller and left it there, cut, once the window grew. A
  float dragged by its title, or put back by a saved layout, goes to its
  corner too.
- The first agent `launch` (or `run` outside tmux) starts on a new server
  no longer shows git-map twice for a moment. A session the workspace
  starts has `TMUX_WORKSPACE=1` from its first moment, so git-map knows it
  is a block here before the workspace binds and opens no mini-map of its
  own (with claude-mods' git-map from this change on).
- A session that left the layout as it found it no longer overwrites its
  project's remembered layout when it ends. With two sessions in one
  repository, the one that ended last won: one with nothing shown wiped out
  the git-map the other had up, and the next session opened with nothing.
  Now a session leaves its layout once you showed, hid, floated, docked or
  moved a block there, or switched layouts; resizing the window is no change.
- Closing the terminal of an agent `launch` (or `run` outside tmux)
  started no longer leaves the agent running out of sight on the
  workspace's server, its layout not remembered. Its pane is detached, so
  the project's layout is remembered as when the agent ends, and then its
  session ends, the agent with it. A detach of tmux's own (`prefix d`)
  leaves the session running, as before.

## 0.6.0-alpha — 2026-11-29

The alpha: tmux-workspace alone, in English, checked on Claude Code, Codex
and agy. What may still change before 1.0, and what will not: the README's
[Alpha](README.md#alpha).

For you:

- The plugins live apart: git-map and agents-status are in
  [claude-mods](https://github.com/iraedeus/claude-mods), examples that are
  not part of tmux-workspace's releases. This repository is tmux-workspace
  alone, and its marketplace is `tmux-workspace`: in Claude Code,
  `/plugin marketplace add iraedeus/tmux-workspace` and
  `/plugin install tmux-workspace@tmux-workspace`; the plugins keep their
  names from the `iraedeus/claude-mods` marketplace (`git-map@claude-mods`).
- The README says what the alpha is, where to get tmux 3.8, and how to make
  a first block in a minute, with screenshots; the config's page says what of
  TOML it reads.
- agy waits no longer for the workspace: its hook answers in about 20 ms
  (it took 0.4 to 0.6 s on every turn and shell command) and works apart.
- `doctor` warns when an agent is at another version than tmux-workspace is
  checked with ([live checks](tmux-workspace/test/live-checks.md)).
- `hook.log` keeps a start's `source` and an end's `reason`.
- `check` says "1 block", not "1 blocks".

For plugins:

- Plugin API 1 is written down: what a plugin may rely on
  ([plugins.md](tmux-workspace/docs/plugins.md#what-a-plugin-may-rely-on)).
  `tmux-workspace watch --path` says where the server's events file is.
- A tmux-workspace speaks the plugin APIs from its oldest to its newest, and
  says which side to update for a plugin out of them.
- The code is laid out anew, and nothing changes for a plugin: the core
  (`src/`) knows no agent by name, each adapter describes itself
  (`adapters/<name>/adapter.ts`, listed in `adapters/index.ts`), the command
  line is read once and each command is a module of `src/commands/`, and
  `workspace.ts` is split by what it does ([adapters.md](tmux-workspace/docs/adapters.md#one-that-comes-with-tmux-workspace)).

Fixed:

- Claude Code: `/clear`, `/new` and `/resume` no longer hide the blocks.
  They end the conversation, not Claude Code, and no new session start
  came to show the blocks again. git-map's mini-map stays too.
- Agents starting at once on one tmux server no longer fail to attach
  ("tmux set-option: unknown value"), and `unbind` brings the look back
  after them: binding is one at a time.
- A Codex or agy session resumed after tmux started again attaches its own
  pane: the pane kept for a session is used only while the agent is still in
  it. A session's folder goes at its end, or after a week.
- An unknown command is named as such even with no tmux server, and
  `unbind` works with a config that does not read.
- In a narrow window a block floats as it shows: by its key, a layout, a
  saved or remembered layout. It used to go into its strip until the window
  was made wide and narrow again
  ([#1](https://github.com/iraedeus/tmux-workspace/issues/1)). A layout saved
  in a narrow window docks its blocks in a wide one.
- An agent started from a terminal (`launch`, or `run` outside tmux) leaves
  what it printed last on the terminal, Claude Code's `claude --resume …`
  say, and `launch` exits with the agent's code, not tmux's
  ([#2](https://github.com/iraedeus/tmux-workspace/issues/2)). An argument
  ending in `;` reaches the agent whole.
- Two hooks at once no longer lose a line of `hook.log`.
- The tests no longer unbind the tmux server of the person running them
  (socket `tmux-workspace`): the borders and keys stayed gone after `npm test`.

## 0.5.0 — 2026-11-28

- Turns: `turn.start` and `turn.end` from Claude Code, Codex and agy, and
  `agent.ask` when an agent asks you something; `attach` and `detach` in the
  events stream. Codex has six hooks now: trust them again in `/hooks`.
- Plugins hook events (`[[hook]]` in `workspace.toml`, run in the background
  after the event), and put a word on the agent's pane (`@ws-badge`, at the
  right of its border).
- agents-status, a plugin: each agent's border names the other agents that
  work or wait for you; `j` lists every agent on the server, `⏎` goes to one,
  `n` starts one in a worktree.
- `tmux-workspace spawn <branch>`: an agent in a git worktree beside the
  repository, in a window of its own; `--done` takes a clean one away.
- `tmux-workspace launch <agent>`: an agent typed in a terminal starts on the
  workspace's own tmux server (socket `tmux-workspace`, tmux out of sight),
  one server for every agent; `install.sh` offers it for `claude`, `codex`
  and `agy` (`~/.config/tmux-workspace/shell.sh`). Outside tmux the
  workspace's commands talk to that server.

## 0.4.0 — 2026-11-28

- tmux-workspace brings no block of its own. agents-map is a plugin beside
  git-map, with a Claude Code mod that adds it to the workspace and hands
  over `work` (the core's Claude Code adapter no longer does).
- `tmux-workspace doctor`: tmux, Node, the binding, the config, the plugins
  and each agent's adapter, ✓ / ! / ✗ with what to do; `--version`.
- `install.sh` and `tmux-workspace setup`: the command on PATH, the bind line
  in tmux's config, the adapters of the agents found, each after a question;
  `--yes`, and `--undo` that puts back exactly what it did.
- Docs: `docs/start.md` per agent, `docs/troubleshooting.md` per line of
  `doctor`.
- Gone: the bundled plugins, `{blocks}` and `blocks/`, `docs/formats.md`; the
  default config's only layout is `focus`.
- Checked on the real agents (Codex 0.172, Antigravity): the hooks go on once
  their call is read, since Codex leaves a background hook's stdin open; Codex
  runs SessionStart with the first message, not when its window opens, and
  `doctor` says so first.

## 0.3.0 — 2026-11-28

- Plugins: a folder with `workspace.toml` brings blocks; the registry
  (`plugin add|remove|list`) and `[[plugin]]` in the config; your config goes
  over the plugins and the default config, `enabled = false` takes a block
  out, `defaults = false` stands alone.
- `tmux-workspace watch`: `event` and `set` as JSON lines.
- git-map is a plugin; its mod adds it to the workspace.
- Removed: bg-log and the plan block, and with them `tasks.json`,
  `plan.json` and the adapters' plan tracking.
- agents-map takes the mouse: a click picks a node, a double click opens its
  plan, the wheel walks.

## 0.2.0 — 2026-11-28

- Adapters: Claude Code (`adapters/claude-code`), Codex (hooks in
  `hooks.json`), Antigravity (an entry in `~/.gemini/config/hooks.json`), and
  `tmux-workspace run -- <command>` for any CLI.
- Events by any name (`git.change`, `turn.end`, …), the agents-map block.

## 0.1.0 — 2026-11-28

- The workspace: blocks in splits, floating and modal panes from one config,
  the menu as a popup, Alt keys, the mouse, layouts remembered per project.
