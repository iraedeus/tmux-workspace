// The hooks read their call from stdin. Codex may leave a background hook's
// stdin open after the call: the hook must not wait for its end, or Codex
// kills it at its timeout before it does or logs anything.

import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { agentPid, hookLog, stateDirOf } from '../adapters/lib/hookIo.ts'
import { stateDir } from '../src/kit.ts'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const dir = mkdtempSync(join(tmpdir(), 'ws-hookio-'))
after(() => rmSync(dir, { recursive: true, force: true }))

/** Waits until `ok` holds, a tenth of a second at a time; fails past `ms`. */
async function until(ok: () => boolean, ms: number): Promise<void> {
  const end = Date.now() + ms
  while (!ok()) {
    if (Date.now() > end) assert.fail('waited too long')
    await new Promise(r => setTimeout(r, 100))
  }
}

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

test('the Antigravity hook answers agy at once and does its call after, though agy leaves stdin open', async () => {
  const took = await runOpen(join(ROOT, 'adapters', 'antigravity', 'hook'), ['Stop'], { hookEventName: 'Stop', conversationId: 'open-2', cwd: dir }, 8000)
  assert.notEqual(took, null, 'it ended by itself')
  // agy waits for each hook: the answer comes before Node has even started.
  assert.ok((took ?? 0) < 150, `answered in ${took} ms`)
  const log = join(dir, 'tmux-workspace', 'antigravity', 'hook.log')
  await until(() => {
    try {
      return / Stop pane \S+ by \S+ -> event turn\.end /.test(readFileSync(log, 'utf8'))
    } catch {
      return false
    }
  }, 8000)
})

test("the Antigravity hook's answer: Stop lets the turn end, the rest asks nothing", () => {
  const env = { ...process.env, XDG_STATE_HOME: dir, TMUX_WORKSPACE_SOCKET: `hookio-none-${process.pid}` }
  delete env.TMUX
  delete env.TMUX_PANE
  const hook = join(ROOT, 'adapters', 'antigravity', 'hook')
  assert.equal(execFileSync(hook, ['Stop'], { env, input: '{"hookEventName":"Stop"}', encoding: 'utf8' }), '{"decision":"stop"}\n')
  assert.equal(execFileSync(hook, ['SessionStart'], { env, input: '{"hookEventName":"SessionStart"}', encoding: 'utf8' }), '{}\n')
})

test("agy's process is found among the ancestors the hook hands over, when the hook itself has none left", async () => {
  // A stand-in for agy's TUI: a process named agy.
  const agy = spawn('bash', ['-c', 'exec -a agy sleep 30'], { stdio: 'ignore' })
  try {
    await until(() => {
      try {
        return readFileSync(`/proc/${agy.pid}/cmdline`, 'utf8').startsWith('agy')
      } catch {
        return false
      }
    }, 3000)
    const isAgy = (p: { args: string[] }) => p.args[0] === 'agy'
    assert.equal(agentPid('/nowhere', isAgy, { TMUX_WORKSPACE_HOOK_ANCESTORS: ` 999999999 ${agy.pid} 1` }), agy.pid)
    assert.equal(agentPid('/nowhere', isAgy, { TMUX_WORKSPACE_HOOK_ANCESTORS: ' 999999999' }), null)
  } finally {
    agy.kill()
  }
})

test("an adapter's folder is in the workspace's state folder, with XDG_STATE_HOME and without", () => {
  for (const env of [{ XDG_STATE_HOME: '/x/state' }, { HOME: '/home/me' }]) {
    assert.equal(stateDirOf(env, 'codex'), join(stateDir(env), 'codex'))
  }
  assert.equal(stateDirOf({ XDG_STATE_HOME: '/x/state' }, 'antigravity'), '/x/state/tmux-workspace/antigravity')
})

test('hookLog: calls at once each leave their line', async () => {
  const logs = mkdtempSync(join(dir, 'log-'))
  const code = `import { hookLog } from ${JSON.stringify(join(ROOT, 'adapters', 'lib', 'hookIo.ts'))}; hookLog(process.argv[1], 'line ' + process.argv[2])`
  await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      new Promise<void>(done => spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', code, logs, String(i)], { stdio: 'ignore' }).on('exit', () => done())),
    ),
  )
  const lines = readFileSync(join(logs, 'hook.log'), 'utf8').trim().split('\n')
  assert.deepEqual([...lines].sort(), Array.from({ length: 20 }, (_, i) => `line ${i}`).sort())
})

test('hookLog: the log keeps the newest lines and does not grow past 400', () => {
  const logs = mkdtempSync(join(dir, 'log-'))
  for (let i = 0; i < 500; i++) hookLog(logs, `line ${i}`)
  const lines = readFileSync(join(logs, 'hook.log'), 'utf8').trim().split('\n')
  assert.ok(lines.length >= 200 && lines.length <= 400, `${lines.length} lines`)
  assert.equal(lines.at(-1), 'line 499')
  assert.equal(lines[0], `line ${500 - lines.length}`)
})
