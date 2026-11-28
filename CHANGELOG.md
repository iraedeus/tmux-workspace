# Changelog

tmux-workspace's versions; git-map and agents-map keep their own in their
`workspace.toml` and `.claude-plugin/plugin.json`.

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
