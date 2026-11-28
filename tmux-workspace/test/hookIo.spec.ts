// The hooks read their call from stdin. Codex may leave a background hook's
// stdin open after the call: the hook must not wait for its end, or Codex
// kills it at its timeout before it does or logs anything.

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { stateDirOf } from '../adapters/lib/hookIo.ts'
import { stateDir } from '../src/kit.ts'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const dir = mkdtempSync(join(tmpdir(), 'ws-hookio-'))
after(() => rmSync(dir, { recursive: true, force: true }))

/** Runs a hook with `call` on stdin, left open; resolves with how long it took to end, or null past `ms`. */
function runOpen(hook: string, args: string[], call: object, ms: number): Promise<number | null> {
  // A socket no server is on: a pane found among the test's own ancestors (the
  // tests may run inside tmux) is never told anything on a real server.
  const env = { ...process.env, XDG_STATE_HOME: dir, TMUX_WORKSPACE_SOCKET: `hookio-none-${process.pid}` }
  delete env.TMUX
  delete env.TMUX_PANE
  const start = Date.now()
  const child = spawn(hook, args, { env, stdio: ['pipe', 'ignore', 'ignore'] })
  child.stdin.write(JSON.stringify(call))
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      child.kill()
      resolve(null)
    }, ms)
    child.on('exit', () => {
      clearTimeout(timer)
      resolve(Date.now() - start)
    })
  })
}

test('the Codex hook does its call and ends though Codex leaves stdin open', async () => {
  const took = await runOpen(join(ROOT, 'adapters', 'codex', 'hook'), [], { hook_event_name: 'Stop', session_id: 'open-1', cwd: dir }, 8000)
  assert.notEqual(took, null, 'it ended by itself')
  assert.match(readFileSync(join(dir, 'tmux-workspace', 'codex', 'hook.log'), 'utf8'), / Stop pane \S+ by \S+ -> event turn\.end /)
})

test('the Antigravity hook too', async () => {
  const took = await runOpen(join(ROOT, 'adapters', 'antigravity', 'hook'), ['Stop'], { hookEventName: 'Stop', conversationId: 'open-2', cwd: dir }, 8000)
  assert.notEqual(took, null, 'it ended by itself')
  assert.match(readFileSync(join(dir, 'tmux-workspace', 'antigravity', 'hook.log'), 'utf8'), / Stop pane \S+ by \S+ -> event turn\.end /)
})

test("an adapter's folder is in the workspace's state folder, with XDG_STATE_HOME and without", () => {
  for (const env of [{ XDG_STATE_HOME: '/x/state' }, { HOME: '/home/me' }]) {
    assert.equal(stateDirOf(env, 'codex'), join(stateDir(env), 'codex'))
  }
  assert.equal(stateDirOf({ XDG_STATE_HOME: '/x/state' }, 'antigravity'), '/x/state/tmux-workspace/antigravity')
})
