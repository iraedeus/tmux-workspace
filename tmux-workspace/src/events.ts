// The events of a tmux server, as a file of JSON lines a block can follow
// (`tmux-workspace watch`): each `event` and each `set`, for the agent's pane
// it was for. A file grown past its limit is renamed to `.1` and starts over;
// a watcher reads the old one to its end before it goes on to the new one, so
// it gets every record once, in order.

import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readSync, renameSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { withLock } from './lock.ts'

export const EVENTS_VERSION = 1

/**
 * An event sent for an agent's pane, values handed over for it (`set`), or
 * the pane attached (with `agent` and `cwd` in `vars`) or detached.
 */
export type EventRecord =
  | { v: number; kind: 'event'; name: string; main: string; vars: Record<string, string>; at: number }
  | { v: number; kind: 'set' | 'attach' | 'detach'; main: string; vars: Record<string, string>; at: number }

/** The size past which the file starts over. */
const LIMIT = 256 * 1024

/** The events file of the tmux server on `socket`, in the state folder `state`. */
export function eventsPath(state: string, socket: string): string {
  const name = socket.replace(/^\/+/, '').replace(/[^A-Za-z0-9_-]+/g, '_')
  return join(state, 'events', `${name}.jsonl`)
}

/**
 * Appends one record, a line of its own (an append of one short line is
 * whole for readers). Past `limit` bytes the file is renamed to `.1` first,
 * under a lock so two writers do not both rename.
 */
export function appendRecord(path: string, record: EventRecord, options: { limit?: number } = {}): void {
  const limit = options.limit ?? LIMIT
  mkdirSync(dirname(path), { recursive: true })
  const line = `${JSON.stringify(record)}\n`
  let size = 0
  try {
    size = statSync(path).size
  } catch {
    // Not there yet.
  }
  if (size + line.length > limit && size > 0) {
    withLock(`${path}.lock`, () => {
      try {
        if (statSync(path).size + line.length > limit) renameSync(path, `${path}.1`)
      } catch {
        // Renamed by another writer meanwhile.
      }
    })
  }
  appendFileSync(path, line)
}

function isRecord(v: unknown): v is EventRecord {
  const r = v as Partial<EventRecord> | null
  if (r === null || typeof r !== 'object' || typeof r.main !== 'string' || typeof r.at !== 'number') return false
  if (typeof r.vars !== 'object' || r.vars === null) return false
  return r.kind === 'set' || r.kind === 'attach' || r.kind === 'detach' || (r.kind === 'event' && typeof (r as { name?: unknown }).name === 'string')
}

export type WatchOptions = {
  /** Only the records for this agent's pane. */
  main?: string
  /** `now`: what comes after the watcher starts; `start`: what the file holds first. */
  since: 'now' | 'start'
  /** How often the file is looked at, in ms. */
  everyMs?: number
}

/**
 * Follows the events file at `path`, calling `on` for each record as it is
 * appended. Lines that are no record are passed over. Until the file is
 * there, waits for it. Returns how to stop.
 */
export function watchEvents(path: string, options: WatchOptions, on: (record: EventRecord) => void): { stop: () => void } {
  let fd: number | undefined
  let ino = 0
  let offset = 0
  let rest = ''
  const buf = Buffer.alloc(64 * 1024)

  const open = (from: 'start' | 'end') => {
    if (!existsSync(path)) return
    fd = openSync(path, 'r')
    const st = fstatSync(fd)
    ino = st.ino
    offset = from === 'end' ? st.size : 0
    rest = ''
  }

  const drain = () => {
    if (fd === undefined) return
    for (;;) {
      const n = readSync(fd, buf, 0, buf.length, offset)
      if (n <= 0) break
      offset += n
      const lines = (rest + buf.subarray(0, n).toString('utf8')).split('\n')
      rest = lines.pop() ?? ''
      for (const line of lines) {
        if (line.trim() === '') continue
        let parsed: unknown
        try {
          parsed = JSON.parse(line)
        } catch {
          continue
        }
        if (!isRecord(parsed)) continue
        if (options.main !== undefined && parsed.main !== options.main) continue
        on(parsed)
      }
    }
  }

  const look = () => {
    if (fd === undefined) {
      // Not there when the watcher started: all of it is new.
      open('start')
      drain()
      return
    }
    drain()
    let now: number | undefined
    try {
      now = statSync(path).ino
    } catch {
      now = undefined
    }
    if (now !== undefined && now !== ino) {
      // Started over: the old file is read to its end, then the new one from its start.
      drain()
      closeSync(fd)
      fd = undefined
      open('start')
      drain()
    }
  }

  open(options.since === 'start' ? 'start' : 'end')
  drain()
  const timer = setInterval(look, options.everyMs ?? 100)
  return {
    stop: () => {
      clearInterval(timer)
      if (fd !== undefined) closeSync(fd)
      fd = undefined
    },
  }
}
