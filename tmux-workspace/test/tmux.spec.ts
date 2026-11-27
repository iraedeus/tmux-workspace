// Against a real tmux on a socket of its own: the person's server is never touched.

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'

import { run, runner } from '../src/cli.ts'
import { panes } from '../src/workspace.ts'
import type { Pane } from '../src/workspace.ts'

const SOCKET = `ws-test-${process.pid}`
const dir = mkdtempSync(join(tmpdir(), 'tmux-workspace-'))
const config = join(dir, 'config.toml')
writeFileSync(
  config,
  `[workspace]
key = "W"

[[block]]
name = "side"
cmd = "sleep 600"
key = "a"
place = "right"
size = "30%"

[[block]]
name = "log"
cmd = "sleep 600; echo {state} {origin}"
key = "b"
place = "float"
anchor = "bottom-right"
width = 40
height = 10
margin_y = 3
show = ["task"]
`,
)

// The CLI reads its config and state from the environment, and must not talk
// to the tmux this test runs in.
delete process.env.TMUX
process.env.TMUX_WORKSPACE_CONFIG = config
process.env.XDG_STATE_HOME = dir
process.env.TMUX_WORKSPACE_SOCKET = SOCKET

const t = runner()
let main = ''
/** The active border's style before the workspace set its own. */
let activeBefore = ''

const ws = (...argv: string[]) => run([...argv, '--main', main], t)
const opt = (name: string) => t(['show-options', '-g', '-v', '-q', name]).trim()
const all = (): Pane[] => panes(t, main)
const block = (name: string) => all().find(p => p.block === name)

before(() => {
  execFileSync('tmux', ['-L', SOCKET, '-f', '/dev/null', 'new-session', '-d', '-s', 'test', '-x', '120', '-y', '40', 'sleep 600'])
  main = t(['display-message', '-p', '-t', 'test', '#{pane_id}']).trim()
})

after(() => {
  try {
    execFileSync('tmux', ['-L', SOCKET, 'kill-server'])
  } catch {
    // Gone already.
  }
  rmSync(dir, { recursive: true, force: true })
})

test('attach marks the pane, sets the look and binds prefix W to the menu', () => {
  assert.equal(opt('pane-border-status'), 'off')
  activeBefore = opt('pane-active-border-style')
  ws('attach')
  assert.equal(t(['show-options', '-p', '-v', '-t', main, '@ws-main']).trim(), '1')
  assert.equal(opt('pane-border-status'), 'top')
  assert.equal(opt('pane-active-border-style'), 'fg=green')
  assert.match(t(['list-keys', '-T', 'prefix', 'W']), /display-menu .*git|display-menu .*side/)
  // Binding again changes nothing it would not undo.
  ws('bind')
  assert.equal(opt('@ws-saved-pane-border-status'), 'off')
})

test('a split block shows on the right and hides again', () => {
  assert.equal(ws('toggle', 'side'), 'shown')
  const side = block('side')
  assert.ok(side !== undefined)
  assert.equal(side.isFloating, false)
  assert.ok(side.left > 70, `right of Claude Code, at ${side.left}`)
  assert.ok(Math.abs(side.width - 36) <= 1, `30% wide, ${side.width}`)
  assert.equal(t(['display-message', '-p', '-t', side.id, '#{pane_title}']).trim(), 'side')
  assert.equal(ws('toggle', 'side'), 'hidden')
  assert.equal(block('side'), undefined)
})

test('an event shows its blocks once, floating at their anchor, with the values handed over', () => {
  assert.equal(ws('event', 'task', '--set', 'state=/tmp/a b.json'), 'log')
  assert.equal(ws('event', 'task'), '')
  const log = block('log')
  assert.ok(log !== undefined)
  assert.equal(log.isFloating, true)
  // The box (borders included) is 40x10 at x 79, y 27: the content one cell in.
  assert.deepEqual([log.left, log.top, log.width, log.height], [80, 28, 38, 8])
  assert.match(t(['display-message', '-p', '-t', log.id, '#{pane_start_command}']), /\/tmp\/a b\.json.*event/)
  assert.equal(t(['show-options', '-p', '-v', '-t', main, '@ws-var-state']).trim(), '/tmp/a b.json')
})

test('m moves a floating block to the next corner', () => {
  const log = block('log')
  assert.ok(log !== undefined)
  assert.equal(ws('move', '--pane', log.id), 'bottom-left')
  const moved = block('log')
  assert.deepEqual([moved?.left, moved?.top], [2, 28])
})

test('x floats a split block and docks it back where it belongs', () => {
  ws('show', 'side')
  const side = block('side')
  assert.ok(side !== undefined)
  assert.equal(ws('toggle-float', '--pane', side.id), 'floating')
  assert.equal(block('side')?.isFloating, true)
  assert.equal(ws('toggle-float', '--pane', side.id), 'docked')
  const docked = block('side')
  assert.equal(docked?.isFloating, false)
  assert.ok((docked?.left ?? 0) > 70, `back on the right, at ${docked?.left}`)
  assert.throws(() => ws('toggle-float', '--pane', main), /Claude Code's pane stays in the layout/)
})

test('save and restore bring the blocks back where they were', () => {
  const before = all().filter(p => p.block !== '').map(p => [p.block, p.isFloating, p.left, p.top, p.width, p.height])
  assert.match(ws('save', 'mine'), /saved/)
  ws('detach')
  assert.equal(all().filter(p => p.block !== '').length, 0)
  assert.match(ws('restore', 'mine'), /restored/)
  const after = all().filter(p => p.block !== '').map(p => [p.block, p.isFloating, p.left, p.top, p.width, p.height])
  assert.deepEqual(after.sort(), before.sort())
  const saved = JSON.parse(readFileSync(join(dir, 'tmux-workspace', 'layouts', 'mine.json'), 'utf8')) as unknown[]
  assert.equal(saved.length, 2)
  assert.throws(() => ws('restore', 'nothing-saved'), /no saved layout "nothing-saved"/)
})

test('a block not in the config is named in the error', () => {
  assert.throws(() => ws('show', 'lazygit'), /no block "lazygit" in the config \(blocks: side, log\)/)
})

test('unbind puts the look and the key back as they were', () => {
  assert.match(run(['unbind'], t), /back as they were/)
  assert.equal(opt('pane-border-status'), 'off')
  assert.equal(opt('pane-active-border-style'), activeBefore)
  assert.equal(opt('@ws-cli'), '')
  assert.throws(() => t(['list-keys', '-T', 'prefix', 'W']))
  assert.match(run(['unbind'], t), /nothing was bound/)
})
