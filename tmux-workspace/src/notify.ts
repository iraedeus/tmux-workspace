// Telling what happened: an event, a `set`, an attach or a detach is written
// to the server's events file (watch reads it) and starts the plugins' hooks
// on it.

import type { Config } from './config.ts'
import { appendRecord, eventsPath } from './events.ts'
import type { EventRecord } from './events.ts'
import { stateDir, WorkspaceError } from './kit.ts'
import type { Tmux } from './tmux.ts'
import { expand } from './workspace/panes.ts'

/** The events file of the tmux server `t` talks to. */
export function serverEvents(t: Tmux): string {
  const socket = t(['display-message', '-p', '#{socket_path}']).trim()
  if (socket === '') throw new WorkspaceError('no tmux server to watch')
  return eventsPath(stateDir(), socket)
}

/** Writes an event or a `set` down for `watch`; a failure to never stands in the way of what was done. */
export function record(t: Tmux, r: EventRecord, config?: Config): void {
  try {
    appendRecord(serverEvents(t), r)
  } catch {
    // No server to name the file by, or the state folder will not take it.
  }
  if (config !== undefined) runHooks(t, config, r)
}

/**
 * The plugins' hooks on this record's event (`attach`, `detach` and `set` by
 * their kinds), each in the background on the tmux server: a hook never holds
 * up the event, and one that fails fails alone. In its command: {root},
 * {main}, {event} and the values the record carried.
 */
function runHooks(t: Tmux, config: Config, r: EventRecord): void {
  const event = r.kind === 'event' ? r.name : r.kind
  for (const h of config.hooks) {
    if (!h.on.includes(event)) continue
    const cmd = expand(h.cmd, { ...r.vars, root: h.root, main: r.main, event })
    try {
      t(['run-shell', '-b', cmd])
    } catch {
      // No server: nobody to tell.
    }
  }
}
