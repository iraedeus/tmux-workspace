# Plugins

A plugin is a folder with a `workspace.toml`: it names the plugin and the
blocks it brings. The workspace reads the plugins' blocks first, then the
default config over them, then your config over that. The core knows nothing
of any one block: git-map, the plan and agents-map are plugins like any other.

## The manifest

```toml
[plugin]
name = "git-map"                 # letters, digits, - and _
version = "0.3.0"                # optional, shown by tmux-workspace
description = "The commit graph" # optional
api = 1                          # the plugin API it was written for; 1 if left out

[[block]]
name = "git-map"
cmd = "{root}/blocks/gitmap --cwd {cwd} --pane {main}"
float_cmd = "{root}/blocks/gitmap-mini --cwd {cwd} --pane {main}"
key = "g"
place = "right"
size = "35%"
order = 10
```

A `[[block]]` takes the fields a block takes in the config (see the README's
[Config](../README.md#config)), and `{root}` in its commands is the plugin's
folder. A manifest has no layouts and no `[workspace]`: those are the
config's.

`order` places a block in a strip it shares: lower first, then in the order
the blocks came. The bundled blocks leave room between them: git-map 10, the
plan 20, bg-log 30, agents-map 40. Without `order` a block comes after them
(100).

A tmux-workspace that speaks another `api` than the manifest's leaves the
plugin out rather than guess at it.

## Where plugins come from

From three places, in this order; a plugin of a name an earlier place had
takes its place, so a copy of your own replaces a bundled one:

1. **Bundled**: the folders of tmux-workspace's `plugins/`, `plan` and
   `agents-map`.
2. **The registry**, which `plugin add` keeps
   (`~/.local/state/tmux-workspace/plugins.json`, or under `$XDG_STATE_HOME`):

   ```sh
   tmux-workspace plugin add ~/Projects/claude-mods/git-map   # its workspace.toml is read first
   tmux-workspace plugin remove git-map
   tmux-workspace plugin list                                 # each plugin, where it came from, what was left out
   ```

   Added again from another folder, a plugin replaces the one there; from the
   same folder, nothing changes. So a harness's mod may add its plugin each
   time a session starts, from wherever its harness keeps it now (a new
   version in Claude Code's cache, say). On a tmux server the workspace is
   bound on, a change binds it again: the new block's key works at once.
3. **Your config**, by folder:

   ```toml
   [[plugin]]
   path = "~/src/my-block"      # ~ is home; a relative path is from the config's folder
   ```

A config with `defaults = false` in `[workspace]` stands alone: neither the
default config nor the bundled plugins go under it; the registry's and its
own still do.

## How your config changes a plugin's block

Your config goes over the plugins and the default config, so it names only
what it changes. A `[[block]]` with the name of a block a plugin brought
changes the fields it names, and the rest stay as the plugin has them:

```toml
[[block]]
name = "agents-map"
place = "right"
```

`enabled = false` takes a block out:

```toml
[[block]]
name = "bg-log"
enabled = false
```

A `[[block]]` with a new name is a block of your own, and needs its `cmd`.
`[[layout]]`s, if your config has any, replace the default ones.

## What is left out, and why

A broken plugin does not take the workspace down: `tmux-workspace check` says
what was left out.

- A manifest that does not read (a typo, an `api` this tmux-workspace does
  not speak): the plugin, with the file and the key.
- A second block of a name another plugin brought: the second one.
- A key two blocks have: a key a later layer gave wins (your config over the
  default, the default over a plugin), and the other block has none. Twice in
  one file is an error, as it always was.
- A layout's block that no plugin brought, say one you removed: its name, from
  that layout.

What your config gets wrong stays an error, naming the key, so a typo is not a
block that quietly does nothing.

## Following events: watch

A block that is up learns of events and of values handed over with `set` by
following them, rather than asking tmux again and again:

```sh
tmux-workspace watch --main "$AGENT_PANE"        # what comes from now on
tmux-workspace watch --main "$AGENT_PANE" --since start   # what is written already, then what comes
```

Each line is one JSON record:

```json
{"v":1,"kind":"event","name":"git.change","main":"%3","vars":{},"at":1764288000000}
{"v":1,"kind":"set","main":"%3","vars":{"plan":"/path/plan.json"},"at":1764288000100}
```

| Field | Means |
|---|---|
| `v` | the record's version, 1 |
| `kind` | `event` for `tmux-workspace event`, `set` for `tmux-workspace set` |
| `name` | an event's name, the known ones by their full names (`task.start`) |
| `main` | the agent's pane it was for |
| `vars` | the `--set` values it carried |
| `at` | milliseconds since the epoch |

Without `--main`, every pane's. `watch` lasts until whoever reads its output
goes away. A block in TypeScript can follow the file itself, as the plan
block does: `watchEvents` in `src/events.ts`.

The records are kept per tmux server, in
`~/.local/state/tmux-workspace/events/<socket>.jsonl`. Past 256 KB the file is
renamed to `.1` and starts over; a watcher reads the old part to its end
before it goes on, so it gets every record once. Only one old part is kept: a
watcher that falls a whole file behind (it was stopped, say) misses what was in
between.

## Writing one

A block that shows the agent's events as they come, in a strip under it.
A folder, say `~/src/events`, with two files.

`workspace.toml`:

```toml
[plugin]
name = "events"
version = "0.1.0"
description = "The agent's events as they come"
api = 1

[[block]]
name = "events"
cmd = "{root}/events {main}"
key = "e"
place = "bottom"
size = 8
```

`events`, the block's program, run in its pane with the agent's pane as its
argument:

```sh
#!/bin/sh
# The agent's events as they come, a JSON line each.
cli=$(tmux show-options -gqv @ws-cli)
exec "$cli" watch --main "$1"
```

Then, once:

```sh
chmod +x ~/src/events/events
tmux-workspace plugin add ~/src/events
```

`prefix W` then `e` (or `Alt+Shift+E`) shows it; the next `git.change` or
`turn.end` is its first line. `tmux-workspace check` says what is wrong with a
manifest, and `plugin add` will not add one that is wrong.

A block is any program: it draws on its pane's terminal, reads its keys, and
ends when you close it. What it may rely on:

- `{root}`, `{cwd}`, `{main}`, `{agent}`, `{origin}` and the values adapters
  hand over (`{plan}`, `{state}`, `{work}`) in its command;
- `@ws-cli` on the server: the `tmux-workspace` command, for `watch`, `event`
  or `set`;
- `@ws-block` on its own pane: its block's name;
- the data files of [formats.md](formats.md), when an adapter writes them.
