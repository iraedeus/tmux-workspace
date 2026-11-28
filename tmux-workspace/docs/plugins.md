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

The plugins in `plugins/` next to the `tmux-workspace` command come with it:
`plan` and `agents-map`.
A config with `defaults = false` in `[workspace]` stands alone: neither the
default config nor these go under it.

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
