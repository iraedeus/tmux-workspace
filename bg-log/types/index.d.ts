/**
 * One background command of the session, as the adapter saw it start: a
 * record of tasks.json (docs/formats.md in tmux-workspace).
 */
export type BgTask = {
  /** The id the harness gave it (Claude Code's: `b964uiwki`). */
  id: string
  /** Its output file. Claude Code appends `[exited with code N]` when it ends. */
  path: string
  command: string
  description?: string
  /** Milliseconds since the epoch, as the times below. */
  startedAt: number
  /** Set when the agent stopped it (Claude's TaskStop): no exit code follows then. */
  stoppedAt?: number
  /** Its exit code, from a harness that knows it; else the output's exit line tells. */
  exitCode?: number
  endedAt?: number
}

declare module 'claude-code' {
  interface PluginState {
    'bg-log': {
      /** The session's background commands, oldest first. */
      tasks: Shaped<BgTask[]>
      /** Which task the fallback pane shows; null follows the newest. */
      selected: string | null
      /** Bumped by the pane's clock so it redraws the output. */
      tick: number
    }
  }
}
