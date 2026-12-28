# Adapters

The workspace knows tmux and one pane in it, the agent's: it places the
blocks around that pane. What runs in the pane, and when something happens
there, an adapter tells it. An adapter is whatever follows the agent: a mod
inside the agent's CLI, a hook script the CLI runs, or a wrapper around it.
It needs nothing from the workspace but its command, so it may be written in
any language.

| Adapter | Where | How it follows the agent |
|---|---|---|
| Claude Code | [`adapters/claude-code`](../adapters/claude-code), this plugin's mod | Claude Code's session and tool events |
| Codex | [`adapters/codex`](../adapters/codex), hooks in Codex's `hooks.json` | Codex's hooks: session, tool calls, turns |
| Antigravity | [`adapters/antigravity`](../adapters/antigravity), an entry in `~/.gemini/config/hooks.json` | agy's hooks: start, tool calls, turns; its process for the end |
| any CLI | `tmux-workspace run -- <command>` | the agent's process and its repository |

## What an adapter does

1. **Attach** when the agent starts in a tmux pane:

   ```sh
   tmux-workspace attach --main "$TMUX_PANE" --agent codex
   ```

   This marks the pane (`@ws-main`), binds the keys, and brings back the
   project's last layout, or the config's `start_layout`. `--agent` names the
   agent: lowercase letters, digits and `-`. Blocks get it as `{agent}`.
   On a pane attached already it binds and names the agent again, and
   leaves the layout as it is.

2. **Send events** as things happen, and hand over what the blocks read:

   ```sh
   tmux-workspace event turn.end --main "$TMUX_PANE"
   tmux-workspace set --main "$TMUX_PANE" --set log=/tmp/build.log
   ```

   The known events and the names any other may take are in the README's
   [Events](../README.md#events). A value handed over with `--set` is kept
   on the agent's pane (`@ws-var-<name>`): a block's `cmd` gets it as
   `{name}`, and a block that is up follows it with `watch`. What a plugin
   reads is the plugin's to say, in its README. An agent that cannot tell an event need not:
   the block shows when its key is pressed.

3. **Detach** when the agent ends:

   ```sh
   tmux-workspace detach --main "$TMUX_PANE"
   ```

   This remembers the project's layout, hides the blocks and takes the mark
   off the pane. The layout is remembered only when the person changed it
   since attach, so a session that left it as it was does not overwrite the
   one another session in the project left. On a pane not attached it does
   nothing, so a second detach does not remember a layout with nothing shown.

Every command takes `--main`: the pane the agent is in. Each one answers at
once, so an adapter can run it from inside the agent's own hooks. A command
that fails exits non-zero with the reason on stderr; an adapter should go on
without the workspace rather than stop the agent.

## Any CLI: `run`

```sh
tmux-workspace run -- codex
tmux-workspace run --agent gemini -- npx @google/gemini-cli
```

`run` is the adapter for a CLI with no hooks of its own. In a tmux pane it
runs the command there, attaches the pane with `--agent` (by default the
command's name), sends `git.change` whenever the repository's HEAD, index or
refs change, whoever changed them, and detaches when the command ends. It
exits with the command's code. Outside tmux, it first starts a tmux session
to do this in, and once the command ends, what it left on its screen is
printed back to the terminal; once the terminal is closed, the pane is
detached and the session ends, as with `launch`. `--no-git` leaves the
repository unwatched.

Ctrl+C and the other keys go to the agent; `run` stays until the agent ends.
What `run` cannot see is what goes on inside the agent: what it works on,
the end of its turn. For those, an adapter has to follow the agent itself;
`run` and such an adapter may work together, `run` for the pane and the
repository, the agent's hooks for the rest.

## Codex

```sh
tmux-workspace adapter install codex   # then, in Codex: /hooks, and trust them
tmux-workspace adapter remove codex
```

`install` adds six hooks to Codex's own `hooks.json` (`$CODEX_HOME`, by
default `~/.codex`), next to whatever hooks are there, and `remove` takes
those six out again. Codex runs no hook it has not been told to trust, so
after installing, and after the hook's path changes, open `/hooks` in Codex
and trust them.

| Codex hook | The workspace |
|---|---|
| `SessionStart` (`startup`, `resume`) | `attach --agent codex` |
| `PostToolUse` `Bash` running git | `git.change` |
| `UserPromptSubmit` | `turn.start` |
| `PermissionRequest` | `agent.ask` |
| `Stop` | `turn.end` |
| `SessionEnd` | `detach` |

All but `SessionEnd` run in the background, so the agent never waits on
them. Codex (0.172) starts its session with the first message, not when its
window opens: `SessionStart`, and so the attach, comes then; a window closed
with no message runs only `SessionEnd`. A background hook's stdin may stay
open after its call: the hook goes on once the call's JSON is whole. Codex in code mode calls its tools from code; the hooks fire for those
calls too.

Codex's hooks are often run by its app server, a daemon apart from any tmux
pane, with no `TMUX` in its environment. So the hook finds Codex's pane, in
this order, by:

1. `$TMUX_PANE`, when the hook has it;
2. the pane found before in the same session, while Codex's TUI is still in
   it (after tmux started again, a resumed session is found anew);
3. the nearest of its ancestors that runs in tmux (the TUI ran the hook);
4. the Codex TUI working in the session's folder (the app server ran it).
   With several there, a starting session takes the newest; another call
   finds none rather than the wrong one.

If `/hooks` in Codex does not list the six hooks after installing, Codex's
app server may still have the hooks it read when it started: restart it
with `codex app-server daemon restart` (it ends the Codex sessions open
now), then start Codex again.

It then talks to the tmux server that pane is on. 3 and 4 read `/proc`, so
on systems without it only 1 and 2 work. Each call leaves a line in
`~/.local/state/tmux-workspace/codex/hook.log` (the last 200): the hook, a
start's `source` and an end's `reason`, the pane and how it was found, what
it did, how long it took, and any error. The pane found for a session is
kept in a folder of the session's own beside the log; the folder goes at the
session's end, or after a week.

`run` and the hooks can go together, `run -- codex` for the repository's
git.change whoever runs git, the hooks for the rest. Both attach and both
detach, and each counts once (see below).

## Antigravity

```sh
tmux-workspace adapter install antigravity   # see them with /hooks in agy
tmux-workspace adapter remove antigravity
```

`install` adds one entry, `tmux-workspace`, to Antigravity's global
`~/.gemini/config/hooks.json`, beside the other entries; `remove` takes it
out. agy waits for each hook (10 s at most), and reads its stdout: the hook
answers at once, `{}`, and lets a Stop through; the work goes on apart, in a
process session of its own, so agy waits no longer than without the
workspace.

| agy hook | The workspace |
|---|---|
| `SessionStart` | `attach --agent antigravity`, and a waiter that detaches once agy ends |
| `PostToolUse` `run_command` running git | `git.change` |
| `UserPromptSubmit` | `turn.start` |
| `Notification` | `agent.ask` |
| `Stop` | `turn.end` |

agy sends no end of session, so the hook leaves a waiter, in a process
session of its own, that looks at agy's process each second and detaches
the pane once it is gone (one per pane; it ends by itself if the pane is
detached some other way). The pane is
found as for Codex, with agy's TUI for Codex's; each call leaves a line in
`~/.local/state/tmux-workspace/antigravity/hook.log`.

## Writing one

- Find the agent's pane: `$TMUX_PANE` in the agent's environment. Outside
  tmux there is no workspace: do nothing.
- Attach once at the start, detach once at the end. An agent with no end
  event can be wrapped by `run`, which detaches for it, or have
  `detachAfter` (`adapters/lib/detachAfter.ts`) wait for its process.
- Write files in a folder of the adapter's own, one per session, and hand
  each over once with `--set` before the event that needs it.
- Keep to the event names of the README where they fit; name the rest after
  the agent or the plugin, as `codex.turn.end`.

### One that comes with tmux-workspace

An adapter in this repository is a folder in `adapters/` with an
`adapter.ts` that describes it to the workspace (`Adapter`, in
[`src/kit.ts`](../src/kit.ts)), and a line in
[`adapters/index.ts`](../adapters/index.ts). The description is all the
workspace knows of the agent: its name and command, how to tell it is on
the machine, which of its command lines are no session (for `launch`), how
to install and remove it (for `adapter`), setup's step, and what `doctor`
looks at and says. What the adapters share (finding the pane, the hook
log, the agents' `hooks.json`, `detachAfter`) is in `adapters/lib/`.

From the workspace's code an adapter takes `run` (`src/cli.ts`) and the
shared modules `src/kit.ts` and `src/tmux.ts`, nothing else; the workspace's
code imports no adapter. `test/boundaries.spec.ts` checks both.
