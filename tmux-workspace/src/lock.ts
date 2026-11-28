// One at a time: a lock that is a directory, so taking it is one mkdir on any
// system. For the commands tmux's hooks start in the background, several at
// once while a window is being resized.

import { mkdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { Tmux } from './tmux.ts'

export type LockOptions = {
  /** How long to wait for another holder; then the work runs anyway. */
  waitMs?: number
  /** A lock older than this was left by a process that died: taken over. */
  staleMs?: number
}

const pause = new Int32Array(new SharedArrayBuffer(4))

function sleep(ms: number): void {
  Atomics.wait(pause, 0, 0, ms)
}

function isTaken(path: string): boolean {
  try {
    mkdirSync(path)
    return true
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') return false
    throw err
  }
}

function isStale(path: string, staleMs: number): boolean {
  try {
    return Date.now() - statSync(path).mtimeMs > staleMs
  } catch {
    // Let go between the two calls: free now.
    return false
  }
}

/**
 * Runs `work` holding the lock at `path`. While another holds it, waits; a
 * lock older than `staleMs` is taken over. Past `waitMs` the work runs
 * without the lock rather than not at all, and leaves the other's lock be.
 */
export function withLock<T>(path: string, work: () => T, options: LockOptions = {}): T {
  const { waitMs = 5_000, staleMs = 15_000 } = options
  const until = Date.now() + waitMs
  let isHeld = isTaken(path)
  while (!isHeld && Date.now() < until) {
    if (isStale(path, staleMs)) rmSync(path, { recursive: true, force: true })
    else sleep(25)
    isHeld = isTaken(path)
  }
  try {
    return work()
  } finally {
    if (isHeld) rmSync(path, { recursive: true, force: true })
  }
}

/**
 * Runs `work` holding a lock of the tmux server `t` talks to, by its pid,
 * named `name`: in $XDG_RUNTIME_DIR, else the temp folder.
 */
export function withServerLock<T>(t: Tmux, name: string, work: () => T, options: LockOptions = {}): T {
  const server = t(['display-message', '-p', '#{pid}']).trim()
  const locks = join(process.env.XDG_RUNTIME_DIR || tmpdir(), 'tmux-workspace')
  mkdirSync(locks, { recursive: true })
  return withLock(join(locks, `${name}-${server}`), work, options)
}
