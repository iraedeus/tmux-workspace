/** One background command of the session, as the mod saw it start. */
export type BgTask = {
  /** The background task id Claude Code gave it (`b964uiwki`). */
  id: string
  /** Its output file; Claude Code appends `[exited with code N]` when it ends. */
  path: string
  command: string
  description?: string
  startedAt: number
  /** Set when Claude stopped it with TaskStop: no exit line follows then. */
  stoppedAt?: number
}

/** A window's body size, as the workspace mod draws it. */
export type BgLogWorkspaceSize = { columns: number; rows: number }

/** One styled run of text in the workspace window. */
export type BgLogWorkspaceSpan = { t: string; c?: string; b?: 1; d?: 1; i?: 1 }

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
    /** The workspace mod's: bg-log reads what it writes there. */
    workspace: {
      sizes: Record<string, BgLogWorkspaceSize>
      press: { seq: number; window: string; key: string } | null
    }
  }
}
