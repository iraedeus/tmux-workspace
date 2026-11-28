// What every command is: a handler that takes the command line, read, and
// what it acts with, and answers what to print; and what most commands share:
// the config in force and the agent's pane.

import type { Parsed } from '../args.ts'
import type { Config } from '../config.ts'
import { WorkspaceError } from '../kit.ts'
import type { Adapter } from '../kit.ts'
import { loadConfig } from '../load.ts'
import type { Tmux } from '../tmux.ts'
import { mainPane, panes } from '../workspace/panes.ts'
import type { Context } from '../workspace/panes.ts'

/** A command that lasts (setup's questions, watch, run, launch): started only by the command itself; its exit code once it ends. */
export type Lasting = { lasts: () => Promise<number> }

/** What a command answers: what to print, with an exit code when it is not 0, or the work that lasts. */
export type Answer = string | { text: string; code: number } | Lasting

/**
 * What a command acts with: tmux, the adapters (only the entry point hands
 * them over: cli/main.ts), and `run`, for a command that runs another.
 */
export type Deps = { t: Tmux; adapters: readonly Adapter[] | undefined; run: (argv: readonly string[], t: Tmux) => string }

export type Handler = (a: Parsed, d: Deps) => Answer

/** The adapters a command needs: the ones handed over, or a failure that says so. */
export function needs(adapters: readonly Adapter[] | undefined, command: string): readonly Adapter[] {
  if (adapters === undefined) throw new WorkspaceError(`${command} needs the adapters: run it as the tmux-workspace command`)
  return adapters
}

/** What a command in the agent's window acts on. */
export type Here = {
  ctx: Context
  config: Config
  /** The config file in force. */
  path: string
  /** The pane the command acts on: --pane, else the active one in the window, else the agent's. */
  target: () => string
  /** The block the command names (its first word); none is a failure. */
  block: () => string
}

/** The config in force and the agent's pane the command acts on (--main, else the one marked near --pane). */
export function here(a: Parsed, t: Tmux): Here {
  const { config, path } = loadConfig()
  const ctx: Context = { t, config, main: mainPane(t, a.main, a.pane) }
  return {
    ctx,
    config,
    path,
    target: () => a.pane ?? panes(t, ctx.main).find(p => p.isActive)?.id ?? ctx.main,
    block: () => {
      const name = a.rest[0]
      if (name === undefined) throw new WorkspaceError(`${a.command} needs a block name`)
      return name
    },
  }
}
