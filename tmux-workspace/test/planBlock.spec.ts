// The plan block in a real tmux on a socket of its own: it follows the plan
// handed over by `set` through the events stream, not by polling.

import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const BLOCK = join(ROOT, 'plugins', 'plan', 'plan')
const CLI = join(ROOT, 'cli', 'tmux-workspace')
const SOCKET = `plan-block-test-${process.pid}`
const dir = mkdtempSync(join(tmpdir(), 'plan-block-'))
const t = (...args: string[]) => execFileSync('tmux', ['-L', SOCKET, ...args], { encoding: 'utf8' })
const env = { ...process.env, TMUX_WORKSPACE_SOCKET: SOCKET, XDG_STATE_HOME: join(dir, 'state') }
delete env.TMUX

const plan = (subject: string) =>
  JSON.stringify({ version: 1, items: [{ id: '1', subject, status: 'in_progress', activeForm: `${subject}ing` }] })

let main = ''
let block = ''
const screen = () => t('capture-pane', '-p', '-t', block)

async function until(what: string, ok: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (ok()) return
    await new Promise(r => setTimeout(r, 50))
  }
  assert.fail(`timed out: ${what}\n${screen()}`)
}

before(() => {
  writeFileSync(join(dir, 'a.json'), plan('Read'))
  writeFileSync(join(dir, 'b.json'), plan('Writ'))
  t('-f', '/dev/null', 'new-session', '-d', '-s', 'test', '-x', '100', '-y', '20', 'sleep 600')
  main = t('display-message', '-p', '-t', 'test', '#{pane_id}').trim()
  block = t('split-window', '-d', '-h', '-l', '50', '-P', '-F', '#{pane_id}', '-e', `XDG_STATE_HOME=${env.XDG_STATE_HOME}`, '-e', 'TMUX_WORKSPACE_PLAN_POLL_MS=600000', '-t', main, `${BLOCK} --pane ${main} --plan ${join(dir, 'a.json')}`).trim()
})

after(() => {
  try {
    t('kill-server')
  } catch {
    // Gone already.
  }
  rmSync(dir, { recursive: true, force: true })
})

test('the block shows the plan it was started with', async () => {
  await until('drawn', () => screen().includes('Reading'))
})

test('a plan handed over with set is shown at once: the block looks at nothing by itself in this test, so watch brought it', async () => {
  const sent = Date.now()
  execFileSync(CLI, ['set', '--main', main, '--set', `plan=${join(dir, 'b.json')}`], { env })
  await until('switched', () => screen().includes('Writing'), 1500)
  assert.ok(Date.now() - sent < 1500)
})

test('watch, a process of its own, prints the pane\'s events as JSON lines as they come, and no other pane\'s', async () => {
  const child = spawn(CLI, ['watch', '--main', main], { env })
  let out = ''
  child.stdout.on('data', (d: Buffer) => {
    out += d.toString()
  })
  try {
    await new Promise(r => setTimeout(r, 300))
    execFileSync(CLI, ['set', '--main', block, '--set', 'x=1'], { env })
    execFileSync(CLI, ['event', 'turn.end', '--main', main], { env })
    await until('a line', () => out.includes('\n'), 3000)
    const lines = out.trim().split('\n').map(l => JSON.parse(l) as { kind: string; name?: string; main: string })
    assert.deepEqual(lines.map(l => [l.kind, l.name, l.main]), [['event', 'turn.end', main]])
  } finally {
    child.kill()
  }
})
