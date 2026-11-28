import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import { withLock } from '../src/lock.ts'

const dir = mkdtempSync(join(tmpdir(), 'tmux-workspace-lock-'))
after(() => rmSync(dir, { recursive: true, force: true }))

test('the lock is held while the work runs and let go after, even when it throws', () => {
  const lock = join(dir, 'a')
  assert.equal(withLock(lock, () => existsSync(lock)), true)
  assert.equal(existsSync(lock), false)
  assert.throws(() => withLock(lock, () => { throw new Error('boom') }), /boom/)
  assert.equal(existsSync(lock), false)
})

test('a lock held by another waits, then the work runs anyway once the wait is over', () => {
  const lock = join(dir, 'b')
  mkdirSync(lock)
  const start = Date.now()
  assert.equal(withLock(lock, () => 'ran', { waitMs: 150, staleMs: 60_000 }), 'ran')
  assert.ok(Date.now() - start >= 150)
  // Not ours: left for its holder.
  assert.equal(existsSync(lock), true)
  rmSync(lock, { recursive: true })
})

test('a lock left by a process that died is taken over', () => {
  const lock = join(dir, 'c')
  mkdirSync(lock)
  const old = new Date(Date.now() - 60_000)
  utimesSync(lock, old, old)
  const start = Date.now()
  assert.equal(withLock(lock, () => existsSync(lock), { waitMs: 5_000, staleMs: 10_000 }), true)
  assert.ok(Date.now() - start < 1_000)
  assert.equal(existsSync(lock), false)
})
