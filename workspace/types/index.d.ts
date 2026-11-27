/**
 * One run of styled text in a window's line. A color is a terminal color name
 * (`red`, `greenBright`, `gray`), painted from the terminal's own scheme; a
 * theme key (`success`) works too, in Claude Code's palette instead.
 */
export type WorkspaceSpan = {
  t: string
  /** A terminal color name, or a theme key. */
  c?: string
  b?: 1
  d?: 1
  i?: 1
}

export type WorkspaceLine = WorkspaceSpan[]

/**
 * A key a window answers while it has the focus: one lowercase letter but the
 * workspace's `w`, `f`, `h`, `m` and `x` (next window, zoom, the key list,
 * move down, float). The first keys that fit show in the box's bottom border,
 * so list them by use.
 */
export type WorkspaceKey = { key: string; label: string }

/** What a mod publishes: one window, drawn again whenever it publishes. */
export type WorkspaceWindow = {
  /** The mod's own id for the window, usually the mod's name. */
  id: string
  title: string
  /** The body, top to bottom; the workspace cuts it to the window's rows. */
  lines: WorkspaceLine[]
  /** A short summary for the window's bar and the row above the prompt. */
  badge?: WorkspaceLine
  keys?: WorkspaceKey[]
  /** Windows are stacked by `order`, then `id`; default 100. */
  order?: number
  /** Its share of the rows left after every window has one; default 1. */
  weight?: number
  /** The body rows it can use at most, the rest going to the others. */
  maxRows?: number
}

/** The body a window is drawn into, in character cells. */
export type WorkspaceSize = { columns: number; rows: number }

/** A key pressed in a window: `seq` grows by one with each press. */
export type WorkspacePress = { seq: number; window: string; key: string }

/**
 * `$.workspace`, the noun this mod adds to `$`. A mod calls it inside a try
 * (it throws a TypeError where the workspace mod is not installed), and learns
 * its window's size from the answer and from the `workspace.sizes` writes, and
 * its key presses from the `workspace.press` writes (hook `state.set`).
 */
export type Workspace = {
  /** Shows or redraws a window; answers the size it is drawn at, if known. */
  publish: (e: WorkspaceWindow) => Promise<{ size: WorkspaceSize | null }>
  /** Takes a window away. */
  remove: (e: { id: string }) => Promise<{ isRemoved: boolean }>
}

declare module 'claude-code' {
  interface EngineInterface {
    workspace: Workspace
  }
  interface PluginState {
    workspace: {
      /** The published windows by id. */
      windows: Record<string, WorkspaceWindow>
      /** The body size each window is drawn at, by id. */
      sizes: Record<string, WorkspaceSize>
      /** The latest key pressed in a window. */
      press: WorkspacePress | null
      /** The window with the focus; null is the first. */
      focus: string | null
      /** The window that has the whole pane, others folded to their borders. */
      zoom: string | null
      /** Whether the focused box lists every key it answers. */
      help: boolean
      /** The windows floating over the transcript, by id. */
      floating: string[]
      /** The person's order of the windows (`m`); the rest follow by `order`. */
      order: string[]
      /** Whether the pane is open: floating windows show above the prompt only while it is not. */
      isOpen: boolean
    }
  }
}
