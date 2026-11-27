// What `$.workspace` keeps of what mods publish: windows of the documented
// shape, cut to size, at most nine. Pure functions behind the noun.

import type { WorkspaceLine, WorkspaceSize, WorkspaceWindow } from '../types'

export const MAX_WINDOWS = 9
export const MAX_LINES = 200
/** Keys a window may claim: a lowercase letter but `f`, `h`, `m`, `w` and `x`, the workspace's. */
export const WINDOW_KEY = /^[a-egi-ln-vyz]$/

type Windows = Readonly<Record<string, WorkspaceWindow>>

function lineOf(l: unknown): WorkspaceLine {
  if (!Array.isArray(l)) return []
  return l
    .filter((s): s is Record<string, unknown> => typeof s === 'object' && s !== null && typeof s.t === 'string')
    .map(s => ({
      t: String(s.t),
      ...(typeof s.c === 'string' ? { c: s.c } : {}),
      ...(s.b === 1 ? { b: 1 as const } : {}),
      ...(s.d === 1 ? { d: 1 as const } : {}),
      ...(s.i === 1 ? { i: 1 as const } : {}),
    }))
}

/** The window as the workspace keeps it, or null when it has no id. */
export function clean(w: WorkspaceWindow): WorkspaceWindow | null {
  if (typeof w !== 'object' || w === null || typeof w.id !== 'string' || w.id === '') return null
  return {
    id: w.id,
    title: typeof w.title === 'string' && w.title !== '' ? w.title : w.id,
    lines: Array.isArray(w.lines) ? w.lines.slice(0, MAX_LINES).map(lineOf) : [],
    ...(w.badge === undefined ? {} : { badge: lineOf(w.badge) }),
    ...(Array.isArray(w.keys)
      ? {
          keys: w.keys
            .filter(k => typeof k?.key === 'string' && WINDOW_KEY.test(k.key) && typeof k.label === 'string')
            .map(k => ({ key: k.key, label: k.label })),
        }
      : {}),
    ...(typeof w.order === 'number' ? { order: w.order } : {}),
    ...(typeof w.weight === 'number' ? { weight: w.weight } : {}),
    ...(typeof w.maxRows === 'number' ? { maxRows: w.maxRows } : {}),
  }
}

/** The windows with `w` shown or redrawn, or null when it is refused. */
export function withWindow(windows: Windows, w: WorkspaceWindow): Record<string, WorkspaceWindow> | null {
  const win = clean(w)
  if (win === null) return null
  if (windows[win.id] === undefined && Object.keys(windows).length >= MAX_WINDOWS) return null
  return { ...windows, [win.id]: win }
}

/** The windows without `id`, or null when there was none. */
export function without(windows: Windows, id: string): Record<string, WorkspaceWindow> | null {
  if (windows[id] === undefined) return null
  const { [id]: _gone, ...rest } = windows
  return rest
}

export function sameSizes(a: Readonly<Record<string, WorkspaceSize>>, b: Readonly<Record<string, WorkspaceSize>>): boolean {
  const ka = Object.keys(a)
  if (ka.length !== Object.keys(b).length) return false
  return ka.every(k => a[k]?.columns === b[k]?.columns && a[k]?.rows === b[k]?.rows)
}
