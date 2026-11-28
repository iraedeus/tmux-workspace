# Data files

What an adapter writes for the bundled blocks, so that they show the same
thing whichever harness runs the agent. An adapter is whatever follows the
agent: the Claude Code mod today. It writes the file, hands its path over
with `--set`, and sends an event when the block should come up:

```sh
tmux-workspace event plan.new --main "$AGENT_PANE" --set plan=/path/to/plan.json
tmux-workspace set --main "$AGENT_PANE" --set plan=/path/to/plan.json   # an update: no block pops up
```

`--set name=value` keeps the value on the agent's pane (`@ws-var-<name>`); a
block's `cmd` gets it as `{name}`. The bundled blocks read the option again
while they run, so a file handed over after they came up reaches them.

## Versions

Each file carries `version`. A reader takes its own version and files without
one (written before versions). A new optional field keeps the version; a
change a reader would get wrong raises it. A reader that finds a version newer
than its own shows nothing from it rather than guess; the plan block says so.

## plan.json, version 1

The agent's plan: the plan block (`{plan}`) follows it.

```json
{
  "version": 1,
  "items": [
    { "id": "1", "subject": "Read the config", "status": "completed" },
    { "id": "2", "subject": "Write the parser", "status": "in_progress", "activeForm": "Writing the parser" },
    { "id": "3", "subject": "Test it", "status": "pending" }
  ]
}
```

| Field | Means |
|---|---|
| `id` | the task's id, a string, unique in the plan |
| `subject` | what the task is, in the imperative |
| `status` | `pending`, `in_progress` or `completed` |
| `activeForm` | optional: the task in its present tense, shown while in progress |

Items in the order to show them. An item without an `id`, a `subject` or a
known `status` is left out. Write the whole plan each time; send `plan.new`
when a plan begins after the last one was done, `set` for every other change.

## tasks.json, version 1

The agent's background commands: bg-log (`{state}`) follows the file and
tails each command's output.

```json
{
  "version": 1,
  "tasks": [
    { "id": "b9", "path": "/tmp/b9.output", "command": "pytest -q", "description": "Run the tests", "startedAt": 1764288000000 },
    { "id": "c2", "path": "/tmp/c2.output", "command": "make", "startedAt": 1764288005000, "exitCode": 2, "endedAt": 1764288031000 }
  ]
}
```

| Field | Means |
|---|---|
| `id` | the harness's id for the command |
| `path` | the file its output goes to, appended as it runs |
| `command` | the command line |
| `description` | optional: what it is for, shown instead of the command |
| `startedAt` | milliseconds since the epoch |
| `stoppedAt` | optional: when the agent stopped it; no exit code follows |
| `exitCode` | optional: how it ended, once it has |
| `endedAt` | optional: when it ended |

Oldest first. A command has ended once it has `exitCode`; without one, bg-log
looks for the line Claude Code appends to the output, `[exited with code N]`.
An adapter for another harness writes `exitCode` instead. Send `task.start`
when a command starts.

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
