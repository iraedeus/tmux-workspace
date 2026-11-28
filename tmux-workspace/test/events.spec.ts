import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, afterEach, test } from 'node:test'

import { run } from '../src/cli.ts'
import { appendRecord, eventsPath, watchEvents } from '../src/events.ts'
import type { EventRecord } from '../src/events.ts'
import type { Tmux } from '../src/workspace.ts'

const dir = mkdtempSync(join(tmpdir(), 'ws-events-'))
/** Every watcher a test starts, stopped after it even when it fails. */
const started: { stop: () => void }[] = []
afterEach(() => {
  for (const w of started.splice(0)) w.stop()
})
after(() => rmSync(dir, { recursive: true, force: true }))

const until = async (what: string, ok: () => boolean) => {
  for (let i = 0; i < 100; i++) {
    if (ok()) return
    await new Promise(r => setTimeout(r, 20))
  }
  assert.fail(`timed out: ${what}`)
}

const follow = (...args: Parameters<typeof watchEvents>) => {
  const w = watchEvents(...args)
  started.push(w)
  return w
}

const rec = (main: string, name: string, at = 1): EventRecord => ({ v: 1, kind: 'event', name, main, vars: {}, at })

test('a server\'s events go to a file named after its socket', () => {
  assert.equal(eventsPath('/state', '/tmp/tmux-1000/claude-ws'), '/state/events/tmp_tmux-1000_claude-ws.jsonl')
})

test('watch hands over what is appended after it starts, for its pane only', async () => {
  const path = join(dir, 'a.jsonl')
  appendRecord(path, rec('%1', 'old'))
  const got: string[] = []
  const w = follow(path, { main: '%1', since: 'now', everyMs: 10 }, r => got.push(r.kind === 'event' ? r.name : 'set'))
  appendRecord(path, rec('%1', 'git.change'))
  appendRecord(path, rec('%2', 'task.start'))
  appendRecord(path, { v: 1, kind: 'set', main: '%1', vars: { plan: '/p.json' }, at: 2 })
  await until('both', () => got.length === 2)
  w.stop()
  assert.deepEqual(got, ['git.change', 'set'])
})

test('since start, what the file holds comes first; before the file is there, watch waits for it', async () => {
  const path = join(dir, 'b', 'b.jsonl')
  const got: string[] = []
  const w = follow(path, { since: 'start', everyMs: 10 }, r => got.push(r.kind === 'event' ? r.name : 'set'))
  appendRecord(path, rec('%1', 'first'))
  await until('first', () => got.length === 1)
  const late: string[] = []
  const w2 = follow(path, { since: 'start', everyMs: 10 }, r => late.push(r.kind === 'event' ? r.name : 'set'))
  await until('replayed', () => late.length === 1)
  w.stop()
  w2.stop()
  assert.deepEqual(late, ['first'])
})

test('a file grown past its limit starts over; a watcher gets every record once, in order', async () => {
  const path = join(dir, 'c.jsonl')
  const got: number[] = []
  const w = follow(path, { since: 'now', everyMs: 5 }, r => got.push(r.at))
  for (let i = 1; i <= 60; i++) {
    appendRecord(path, rec('%1', 'tick', i), { limit: 400 })
    // At most one start-over between two looks: the file keeps one old part (.1), not more.
    if (i % 3 === 0) await new Promise(r => setTimeout(r, 30))
  }
  await until('all 60', () => got.length >= 60)
  w.stop()
  assert.deepEqual(got, Array.from({ length: 60 }, (_, i) => i + 1))
  assert.ok(existsSync(`${path}.1`), 'the old part is kept beside it')
})

test('a line that is no record is passed over', async () => {
  const path = join(dir, 'd.jsonl')
  const got: string[] = []
  const w = follow(path, { since: 'now', everyMs: 10 }, r => got.push(r.kind))
  appendRecord(path, rec('%1', 'x'))
  const { appendFileSync } = await import('node:fs')
  appendFileSync(path, 'not json\n{"v":1}\n')
  appendRecord(path, rec('%1', 'y'))
  await until('two', () => got.length === 2)
  w.stop()
})

test('set and event are written down for watch, beside what they do', () => {
  const kept = process.env.XDG_STATE_HOME
  process.env.XDG_STATE_HOME = join(dir, 'state')
  const t: Tmux = args => {
    if (args[0] === 'display-message' && args.includes('#{socket_path}')) return '/tmp/tmux-1000/test\n'
    if (args[0] === 'display-message') return '%3\n'
    if (args[0] === 'list-panes') return ''
    return ''
  }
  try {
    run(['set', '--main', '%3', '--set', 'plan=/p.json'], t)
    run(['event', 'turn.end', '--main', '%3'], t)
    const lines = readFileSync(join(dir, 'state', 'tmux-workspace', 'events', 'tmp_tmux-1000_test.jsonl'), 'utf8').trim().split('\n')
    const records = lines.map(l => JSON.parse(l) as EventRecord)
    assert.deepEqual(
      records.map(r => [r.kind, r.kind === 'event' ? r.name : '', r.main, r.vars]),
      [
        ['set', '', '%3', { plan: '/p.json' }],
        ['event', 'turn.end', '%3', {}],
      ],
    )
  } finally {
    if (kept === undefined) delete process.env.XDG_STATE_HOME
    else process.env.XDG_STATE_HOME = kept
  }
})
