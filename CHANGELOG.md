# Changelog

tmux-workspace's versions; git-map and agents-map keep their own in their
`workspace.toml` and `.claude-plugin/plugin.json`.

## Unreleased

- Claude Code: `/clear`, `/new` and `/resume` no longer hide the blocks.
  They end the conversation, not Claude Code, and no new session start
  came to show the blocks again. git-map's mini-map stays too.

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
