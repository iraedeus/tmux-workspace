# What adapters hand over

What an adapter hands the bundled blocks, so that they show the same thing
whichever harness runs the agent. An adapter is whatever follows the agent
(docs/adapters.md). It hands a value over with `--set`, kept on the agent's
pane (`@ws-var-<name>`); a block's `cmd` gets it as `{name}`, and a block that
is up follows it with `watch` (docs/plugins.md):

```sh
tmux-workspace set --main "$AGENT_PANE" --set work=/path/repo/.agents/initializers
```

A file an adapter writes for a block carries `version`. A reader takes its own
version and files without one (written before versions). A new optional field
keeps the version; a change a reader would get wrong raises it. A reader that
finds a version newer than its own shows nothing from it rather than guess.

## work

Not a file: the folder of the work in `.agents` the agent is busy with, for
the agents-map block. An adapter hands it over when the agent reads or changes
a file of `.agents/<work>/`, and again only when it changes:

```sh
tmux-workspace set --main "$AGENT_PANE" --set work=/path/repo/.agents/initializers
```

The block shows that work unless one is pinned by hand (`w` in the block,
kept in `@agents-map-work` on the agent's pane). A folder that is no work,
such as `.agents/skills`, is passed over. Without it the block goes by the
branch's name, then by the plans changed last. The Claude Code adapter hands
it over after `Read`, `Edit`, `Write`, `MultiEdit` and `NotebookEdit`.
