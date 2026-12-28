// Against a real tmux on a socket of its own: the person's server is never touched.

import assert from 'node:assert/strict'
import { execFile, execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { promisify } from 'node:util'

import { handle as agyHandle, reply as agyReply } from '../adapters/antigravity/hook.ts'
import { handle } from '../adapters/codex/hook.ts'
import { detachAfter } from '../adapters/lib/detachAfter.ts'
import { run } from '../src/cli.ts'
import { CLI, ROOT } from '../src/kit.ts'
import { runner } from '../src/tmux.ts'
import { projectKey } from '../src/workspace/layout.ts'
import { panes } from '../src/workspace/panes.ts'
import type { Pane } from '../src/workspace/panes.ts'

const SOCKET = `ws-test-${process.pid}`
const dir = mkdtempSync(join(tmpdir(), 'tmux-workspace-'))
const config = join(dir, 'config.toml')
writeFileSync(
  config,
  `[workspace]
key = "W"
defaults = false

[[block]]
name = "side"
cmd = "sleep 600"
float_cmd = "sleep 601"
key = "a"
place = "right"
size = "30%"
share = "60%"

[[block]]
name = "log"
cmd = "sleep 602"
key = "b"
place = "right"
share = "40%"
event_place = "float"
anchor = "top-left"
width = 30
height = 8
show = ["git"]

[[block]]
name = "pop"
cmd = "sleep 600; echo {state} {origin}"
key = "p"
place = "float"
anchor = "bottom-right"
width = 40
height = 10
margin_y = 3
show = ["task"]

[[layout]]
name = "focus"
blocks = []

[[layout]]
name = "both"
blocks = ["side", "log"]
`,
)

// The CLI reads its config and state from the environment, and must not talk
// to the tmux this test runs in.
delete process.env.TMUX
process.env.TMUX_WORKSPACE_CONFIG = config
process.env.XDG_STATE_HOME = dir
process.env.TMUX_WORKSPACE_SOCKET = SOCKET

const t = runner()
const execFileAsync = promisify(execFile)
let main = ''
/** The active border's style before the workspace set its own. */
let activeBefore = ''

const ws = (...argv: string[]) => run([...argv, '--main', main], t)
const opt = (name: string) => t(['show-options', '-g', '-v', '-q', name]).trim()
const all = (): Pane[] => panes(t, main)
const block = (name: string) => all().find(p => p.block === name)
const startCommand = (id: string) => t(['display-message', '-p', '-t', id, '#{pane_start_command}'])

before(() => {
  execFileSync('tmux', ['-L', SOCKET, '-f', '/dev/null', 'new-session', '-d', '-s', 'test', '-x', '120', '-y', '40', 'sleep 600'])
  main = t(['display-message', '-p', '-t', 'test', '#{pane_id}']).trim()
})

after(() => {
  let socket = ''
  try {
    socket = t(['display-message', '-p', '#{socket_path}']).trim()
    execFileSync('tmux', ['-L', SOCKET, 'kill-server'])
  } catch {
    // Gone already.
  }
  // tmux leaves the socket file of a server killed so.
  if (socket !== '') rmSync(socket, { force: true })
  rmSync(dir, { recursive: true, force: true })
})

test('attach marks the pane, sets the look and binds prefix W to the menu', () => {
  assert.equal(opt('pane-border-status'), 'off')
  activeBefore = opt('pane-active-border-style')
  ws('attach')
  assert.equal(t(['show-options', '-p', '-v', '-t', main, '@ws-main']).trim(), '1')
  assert.equal(opt('pane-border-status'), 'top')
  assert.equal(opt('pane-active-border-style'), 'fg=green')
  assert.match(t(['list-keys', '-T', 'prefix', 'W']), /menu --pane #\{pane_id\} --client #\{client_name\}/)
  // Binding again changes nothing it would not undo.
  ws('bind')
  assert.equal(opt('@ws-saved-pane-border-status'), 'off')
})

test('a split block shows on the right and hides again', () => {
  assert.equal(ws('toggle', 'side'), 'shown')
  const side = block('side')
  assert.ok(side !== undefined)
  assert.equal(side.isFloating, false)
  assert.ok(side.left > 70, `right of the agent, at ${side.left}`)
  assert.ok(Math.abs(side.width - 36) <= 1, `30% wide, ${side.width}`)
  assert.equal(t(['display-message', '-p', '-t', side.id, '#{pane_title}']).trim(), 'side')
  assert.equal(ws('toggle', 'side'), 'hidden')
  assert.equal(block('side'), undefined)
})

test('blocks of one place share a strip, stacked in the order of the config', () => {
  ws('show', 'log')
  ws('show', 'side')
  const side = block('side')
  const log = block('log')
  assert.ok(side !== undefined && log !== undefined)
  assert.equal(side.left, log.left, 'one strip')
  assert.ok(side.top < log.top, `side, first in the config, on top: ${side.top} < ${log.top}`)
  // Shares of 60% and 40%: the strip's rows split 3:2.
  const rows = side.height + log.height
  assert.ok(Math.abs(log.height - Math.round(rows * 0.4)) <= 1, `log takes 40% of ${rows} rows: ${log.height}`)
  ws('layout', 'focus')
})

test('a layout shows its blocks and hides the others', () => {
  ws('show', 'pop')
  assert.match(ws('layout', 'both'), /side, log/)
  assert.deepEqual(all().filter(p => p.block !== '').map(p => p.block).sort(), ['log', 'side'])
  ws('layout', 'focus')
  assert.equal(all().filter(p => p.block !== '').length, 0)
  assert.throws(() => ws('layout', 'nowhere'), /no layout "nowhere"/)
})

test('a floating block runs its floating view, and its own command again once docked', () => {
  ws('layout', 'both')
  const side = block('side')
  assert.ok(side !== undefined)
  assert.equal(ws('toggle-float', '--pane', side.id), 'floating')
  assert.match(startCommand(side.id), /sleep 601/)
  assert.equal(t(['display-message', '-p', '-t', side.id, '#{pane_title}']).trim(), 'side')
  assert.equal(ws('toggle-float', '--pane', side.id), 'docked')
  assert.match(startCommand(side.id), /sleep 600/)
  // Back in the strip it shares with log.
  assert.equal(block('side')?.left, block('log')?.left)
  ws('layout', 'focus')
})

test('an event may show a block somewhere else than its strip: floating', () => {
  assert.equal(ws('event', 'git'), 'log')
  const log = block('log')
  assert.ok(log !== undefined)
  assert.equal(log.isFloating, true)
  assert.deepEqual([log.left, log.top, log.width, log.height], [2, 2, 28, 6])
  ws('hide', 'log')
  // Shown by a key it goes to its strip.
  ws('show', 'log')
  assert.equal(block('log')?.isFloating, false)
  ws('hide', 'log')
})

test('an event by its full name shows the blocks listed under its old one', () => {
  assert.equal(ws('event', 'git.change'), 'log')
  ws('hide', 'log')
  assert.equal(ws('event', 'nobody.listens'), '')
  assert.throws(() => ws('event', 'Not An Event'), /not an event name/)
})

test('an event shows its blocks once, floating at their anchor, with the values handed over', () => {
  assert.equal(ws('event', 'task', '--set', 'state=/tmp/a b.json'), 'pop')
  assert.equal(ws('event', 'task'), '')
  const log = block('pop')
  assert.ok(log !== undefined)
  assert.equal(log.isFloating, true)
  // The box (borders included) is 40x10 at x 79, y 27: the content one cell in.
  assert.deepEqual([log.left, log.top, log.width, log.height], [80, 28, 38, 8])
  assert.match(t(['display-message', '-p', '-t', log.id, '#{pane_start_command}']), /\/tmp\/a b\.json.*event/)
  assert.equal(t(['show-options', '-p', '-v', '-t', main, '@ws-var-state']).trim(), '/tmp/a b.json')
})

test('+ and - resize a block: along its strip when tiled, both ways when floating', () => {
  const pop = block('pop')
  assert.ok(pop !== undefined)
  ws('resize', '+', '--pane', pop.id)
  const bigger = block('pop')
  assert.deepEqual([bigger?.width, bigger?.height], [pop.width + 8, pop.height + 3])
  ws('resize', '-', '--pane', pop.id)
  assert.deepEqual([block('pop')?.width, block('pop')?.height], [pop.width, pop.height])
  assert.throws(() => ws('resize', '*', '--pane', pop.id), /resize takes \+ or -/)
})

test('m moves a floating block to the next corner', () => {
  const log = block('pop')
  assert.ok(log !== undefined)
  assert.equal(ws('move', '--pane', log.id), 'bottom-left')
  const moved = block('pop')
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
  assert.throws(() => ws('toggle-float', '--pane', main), /The agent's pane stays in the layout/)
})

test('save and restore bring the blocks back where they were', () => {
  const before = all().filter(p => p.block !== '').map(p => [p.block, p.isFloating, p.left, p.top, p.width, p.height])
  assert.match(ws('save', 'mine'), /saved/)
  ws('layout', 'focus')
  assert.equal(all().filter(p => p.block !== '').length, 0)
  assert.match(ws('restore', 'mine'), /restored/)
  const after = all().filter(p => p.block !== '').map(p => [p.block, p.isFloating, p.left, p.top, p.width, p.height])
  assert.deepEqual(after.sort(), before.sort())
  const saved = JSON.parse(readFileSync(join(dir, 'tmux-workspace', 'layouts', 'mine.json'), 'utf8')) as unknown[]
  assert.equal(saved.length, 2)
  assert.throws(() => ws('restore', 'nothing-saved'), /no saved layout "nothing-saved"/)
})

test('save keeps the layout for this project too: the next session there opens with it', () => {
  ws('layout', 'both')
  assert.equal(ws('save', 'mine'), 'saved side, log (mine, and for this project)')
  const cwd = t(['display-message', '-p', '-t', main, '#{pane_current_path}']).trim()
  const root = execFileSync('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
  const remembered = join(dir, 'tmux-workspace', 'projects', `${projectKey(root)}.json`)
  assert.deepEqual(readFileSync(remembered, 'utf8'), readFileSync(join(dir, 'tmux-workspace', 'layouts', 'mine.json'), 'utf8'))
  // Another agent's session in that project, in a window of its own.
  const next = t(['new-window', '-d', '-P', '-F', '#{pane_id}', '-t', 'test', '-c', cwd, 'sleep 600']).trim()
  run(['attach', '--main', next], t)
  assert.deepEqual(panes(t, next).filter(p => p.block !== '').map(p => p.block).sort(), ['log', 'side'])
  t(['kill-window', '-t', next])
  ws('layout', 'focus')
})

test('with remember off, save keeps the layout under its name alone', () => {
  const off = join(dir, 'no-remember.toml')
  writeFileSync(off, readFileSync(config, 'utf8').replace('defaults = false', 'defaults = false\nremember = false'))
  const cwd = t(['display-message', '-p', '-t', main, '#{pane_current_path}']).trim()
  const root = execFileSync('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
  const remembered = join(dir, 'tmux-workspace', 'projects', `${projectKey(root)}.json`)
  rmSync(remembered, { force: true })
  process.env.TMUX_WORKSPACE_CONFIG = off
  try {
    ws('show', 'side')
    assert.equal(ws('save', 'alone'), 'saved side (alone)')
  } finally {
    process.env.TMUX_WORKSPACE_CONFIG = config
  }
  assert.equal(existsSync(join(dir, 'tmux-workspace', 'layouts', 'alone.json')), true)
  assert.equal(existsSync(remembered), false)
  ws('layout', 'focus')
})

test('a block not in the config is named in the error', () => {
  assert.throws(() => ws('show', 'lazygit'), /no block "lazygit" in the config \(blocks: side, log, pop\)/)
})

test('bind sets up the mouse: buttons in the titles, double click, right click, dragging a float', () => {
  assert.match(opt('pane-border-format'), /range=control\|7/)
  assert.match(t(['list-keys', '-T', 'root', 'DoubleClick1Border']), /toggle-float/)
  assert.match(t(['list-keys', '-T', 'root', 'MouseDown3Border']), /menu/)
  // Dragging the title moves a floating pane; the edges keep tmux's own resizing.
  assert.match(t(['list-keys', '-T', 'root', 'MouseDrag1Control5']), /pane_floating_flag.*move-pane -M.*resize-pane -M/)
  assert.match(t(['list-keys', '-T', 'root', 'MouseDrag1Border']), /resize-pane -M$/m)
  assert.match(t(['list-keys', '-T', 'root', 'DoubleClick1Control5']), /toggle-float/)
  assert.match(t(['list-keys', '-T', 'root', 'MouseDown1Control5']), /select-pane -t =/)
  assert.match(t(['list-keys', '-T', 'root', 'MouseDown1Control7']), /toggle-float/)
  assert.match(t(['list-keys', '-T', 'prefix', 'W']), /menu --pane/)
})

test('a refused click leaves the agent\'s pane as it was, not in a view of "returned 1"', async () => {
  // As the double click on the agent's title runs it: tmux shows a run-shell
  // that exits non-zero in the pane, and the pane stops taking keys.
  const cli = join(import.meta.dirname, '..', 'cli', 'tmux-workspace')
  const inMode = () => t(['display-message', '-p', '-t', main, '#{pane_in_mode}']).trim() === '1'
  t(['run-shell', '-b', '-t', main, `${cli} --quiet toggle-float --pane ${main}`])
  // The command takes well under a second; the view would come right after it.
  const deadline = Date.now() + 3000
  while (Date.now() < deadline && !inMode()) await new Promise(r => setTimeout(r, 100))
  assert.equal(inMode(), false)
})

test('Alt keys and the resize hook come with bind', () => {
  assert.match(t(['list-keys', '-T', 'root', 'M-A']), /toggle side/)
  assert.match(t(['list-keys', '-T', 'root', 'M-1']), /layout focus/)
  assert.match(t(['show-hooks', '-g', 'window-resized']), /adapt/)
})

test('in a narrow window the strips float, and dock back once it is wide', () => {
  ws('layout', 'both')
  t(['resize-window', '-t', 'test', '-x', '90', '-y', '40'])
  assert.match(ws('adapt'), /floated side, log/)
  assert.deepEqual(all().filter(p => p.block !== '').map(p => [p.block, p.isFloating]).sort(), [['log', true], ['side', true]])
  t(['resize-window', '-t', 'test', '-x', '120', '-y', '40'])
  assert.match(ws('adapt'), /docked side, log/)
  assert.deepEqual(all().filter(p => p.block !== '').map(p => [p.block, p.isFloating]).sort(), [['log', false], ['side', false]])
  ws('layout', 'focus')
})

test('in a narrow window a block floats as it shows: by its key, a layout, a saved layout, each to a corner of its own', () => {
  const where = () => all().filter(p => p.block !== '').map(p => [p.block, p.isFloating]).sort()
  const corners = () => all().filter(p => p.block !== '').map(p => t(['show-options', '-p', '-v', '-q', '-t', p.id, '@ws-anchor']).trim())
  ws('layout', 'focus')
  t(['resize-window', '-t', 'test', '-x', '90', '-y', '40'])
  ws('toggle', 'side')
  assert.deepEqual(where(), [['side', true]], 'shown by its key')
  ws('layout', 'focus')
  ws('layout', 'both')
  assert.deepEqual(where(), [['log', true], ['side', true]], 'a layout')
  assert.equal(new Set(corners()).size, 2, `a corner each: ${corners().join(' ')}`)
  ws('save', 'narrow-test')
  ws('layout', 'focus')
  ws('restore', 'narrow-test')
  assert.deepEqual(where(), [['log', true], ['side', true]], 'a saved layout')
  // Saved while narrow, it is the strips' layout: wide, they dock.
  ws('layout', 'focus')
  t(['resize-window', '-t', 'test', '-x', '120', '-y', '40'])
  ws('restore', 'narrow-test')
  assert.deepEqual(where(), [['log', false], ['side', false]], 'saved narrow, restored wide')
  ws('layout', 'focus')
})

test('adapt runs one at a time: resize hooks firing together leave the blocks right', async () => {
  // As a window being dragged narrow and back fires the hook again and again.
  const adapts = (n: number) =>
    Promise.all(Array.from({ length: n }, () => execFileAsync(CLI, ['--quiet', 'adapt', '--main', main])))
  const where = () => all().filter(p => p.block !== '').map(p => [p.block, p.isFloating]).sort()
  ws('layout', 'both')
  t(['resize-window', '-t', 'test', '-x', '90', '-y', '40'])
  await adapts(4)
  assert.deepEqual(where(), [['log', true], ['side', true]])
  t(['resize-window', '-t', 'test', '-x', '120', '-y', '40'])
  await adapts(4)
  assert.deepEqual(where(), [['log', false], ['side', false]])
  ws('layout', 'focus')
})

test('a floating block goes back to its corner once the window is big again, at the size + left it', () => {
  const box = () => {
    const p = block('pop')
    return [p?.left, p?.top, p?.width, p?.height]
  }
  ws('layout', 'focus')
  ws('show', 'pop')
  assert.deepEqual(box(), [80, 28, 38, 8])
  // tmux pushes it inside the smaller window; adapt puts it at its corner there.
  t(['resize-window', '-t', 'test', '-x', '60', '-y', '20'])
  ws('adapt')
  assert.deepEqual(box(), [20, 8, 38, 8])
  t(['resize-window', '-t', 'test', '-x', '120', '-y', '40'])
  ws('adapt')
  assert.deepEqual(box(), [80, 28, 38, 8])
  // + makes it 48x13 (borders included); a window too small cuts it, a big one gives it back.
  ws('resize', '+', '--pane', block('pop')?.id ?? '')
  t(['resize-window', '-t', 'test', '-x', '40', '-y', '12'])
  ws('adapt')
  assert.deepEqual(box(), [1, 1, 38, 10])
  t(['resize-window', '-t', 'test', '-x', '120', '-y', '40'])
  ws('adapt')
  assert.deepEqual(box(), [72, 25, 46, 11])
  ws('layout', 'focus')
})

test('a session leaves its project\'s layout, and the next one there starts with it', () => {
  ws('layout', 'both')
  ws('detach')
  assert.equal(all().filter(p => p.block !== '').length, 0)
  ws('attach')
  assert.deepEqual(all().filter(p => p.block !== '').map(p => p.block).sort(), ['log', 'side'])
  ws('layout', 'focus')
  ws('detach')
})

test('attach and detach twice, as run and an agent\'s hooks together do: the layout is kept', () => {
  ws('attach')
  ws('layout', 'both')
  ws('attach')
  assert.deepEqual(all().filter(p => p.block !== '').map(p => p.block).sort(), ['log', 'side'])
  ws('detach')
  assert.match(ws('detach'), /not attached/)
  assert.equal(t(['show-options', '-p', '-qv', '-t', main, '@ws-main']).trim(), '')
  // The second detach saw no blocks, and left the remembered layout as the first kept it.
  ws('attach')
  assert.deepEqual(all().filter(p => p.block !== '').map(p => p.block).sort(), ['log', 'side'])
  ws('layout', 'focus')
  ws('detach')
  ws('attach')
})

test('a session that left the layout as it found it does not overwrite the one another session there changed', () => {
  const cwd = t(['display-message', '-p', '-t', main, '#{pane_current_path}']).trim()
  const root = execFileSync('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
  const file = join(dir, 'tmux-workspace', 'projects', `${projectKey(root)}.json`)
  const remembered = () => readFileSync(file, 'utf8')
  const shown = () => (JSON.parse(remembered()) as { block: string }[]).map(s => s.block).sort()
  // A second session in the same project: another window, its own agent's pane.
  const other = t(['new-window', '-d', '-P', '-F', '#{pane_id}', '-t', 'test', '-c', cwd, 'sleep 600']).trim()
  const wsB = (...argv: string[]) => run([...argv, '--main', other], t)
  const inB = () => panes(t, other).filter(p => p.block !== '').map(p => p.block).sort()
  try {
    // B starts with nothing shown; A shows both and ends; B ends after A.
    assert.deepEqual(shown(), [])
    wsB('attach')
    ws('layout', 'both')
    ws('detach')
    assert.deepEqual(shown(), ['log', 'side'])
    wsB('detach')
    assert.deepEqual(shown(), ['log', 'side'], 'B changed nothing: A\'s layout stays')
    wsB('attach')
    assert.deepEqual(inB(), ['log', 'side'], 'the next session opens with it')

    // Hiding a block is a change.
    wsB('hide', 'log')
    wsB('detach')
    assert.deepEqual(shown(), ['side'])
    // Showing one is too.
    wsB('attach')
    wsB('show', 'pop')
    wsB('detach')
    assert.deepEqual(shown(), ['pop', 'side'])

    // A resize alone is not: the window narrow (side floats) and then at another size.
    wsB('attach')
    const before = remembered()
    const win = t(['display-message', '-p', '-t', other, '#{window_id}']).trim()
    t(['resize-window', '-t', win, '-x', '90', '-y', '30'])
    wsB('adapt')
    assert.ok(panes(t, other).find(p => p.block === 'side')?.isFloating, 'side floats in the narrow window')
    t(['resize-window', '-t', win, '-x', '140', '-y', '45'])
    wsB('adapt')
    wsB('detach')
    assert.equal(remembered(), before, 'not written again')

    // A floating block moved to another corner is a change.
    wsB('attach')
    wsB('move', '--pane', panes(t, other).find(p => p.block === 'pop')?.id ?? '')
    wsB('detach')
    assert.notEqual(remembered(), before)

    // Hiding everything is a change too: an empty layout is remembered.
    wsB('attach')
    wsB('layout', 'focus')
    wsB('detach')
    assert.deepEqual(shown(), [])

    // A pane attached before the shape was kept writes as it always did.
    wsB('attach')
    wsB('show', 'side')
    wsB('detach')
    wsB('attach')
    t(['set-option', '-p', '-u', '-t', other, '@ws-attached-layout'])
    writeFileSync(file, '[]\n')
    wsB('detach')
    assert.deepEqual(shown(), ['side'])
  } finally {
    t(['kill-pane', '-a', '-t', other])
    t(['kill-window', '-t', other])
  }
  ws('attach')
  ws('layout', 'focus')
})

test('after a save, a session that goes back to the layout it started with leaves that one', () => {
  const cwd = t(['display-message', '-p', '-t', main, '#{pane_current_path}']).trim()
  const root = execFileSync('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
  const file = join(dir, 'tmux-workspace', 'projects', [projectKey(root), 'json'].join('.'))
  const shown = () => (JSON.parse(readFileSync(file, 'utf8')) as { block: string }[]).map(s => s.block).sort()
  ws('detach')
  writeFileSync(file, '[]\n')
  ws('attach')
  ws('show', 'side')
  ws('save', 'mine')
  assert.deepEqual(shown(), ['side'])
  // Back to the empty layout the session started with: a change from the saved one.
  ws('hide', 'side')
  ws('detach')
  assert.deepEqual(shown(), [])
  ws('attach')
  ws('layout', 'focus')
})

/** Waits for `ok`, polling; fails after `ms`. */
async function until(what: string, ok: () => boolean, ms = 8000): Promise<void> {
  const end = Date.now() + ms
  while (!ok()) {
    if (Date.now() > end) assert.fail(`waited for ${what}`)
    await new Promise(r => setTimeout(r, 100))
  }
}

test('run: any agent\'s CLI in a pane, attached; the repository sends git.change; it detaches when the agent ends', async () => {
  const repo = join(dir, 'repo')
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { stdio: 'ignore' })
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  // The agent: waits for a file, then ends with 3.
  const agent = `${CLI} run --agent probe -- sh -c 'while [ ! -e stop ]; do sleep 0.1; done; exit 3'`
  const pane = t(['new-window', '-d', '-P', '-F', '#{pane_id}', '-t', 'test', '-c', repo, agent]).trim()
  t(['set-option', '-p', '-t', pane, 'remain-on-exit', 'on'])
  const opt = (name: string) => t(['show-options', '-p', '-qv', '-t', pane, name]).trim()
  await until('the pane marked', () => opt('@ws-main') === '1')
  assert.equal(opt('@ws-var-agent'), 'probe')
  // A commit, by whoever: log shows on git.
  writeFileSync(join(repo, 'a.txt'), 'a\n')
  git('add', 'a.txt')
  git('commit', '-q', '-m', 'a')
  await until('log shown by git.change', () => panes(t, pane).some(p => p.block === 'log'))
  writeFileSync(join(repo, 'stop'), '')
  await until('the agent ended', () => t(['display-message', '-p', '-t', pane, '#{pane_dead}']).trim() === '1')
  assert.equal(t(['display-message', '-p', '-t', pane, '#{pane_dead_status}']).trim(), '3')
  // Detached: its blocks are gone with it.
  await until('the blocks hidden', () => panes(t, pane).every(p => p.block === ''))
  t(['kill-window', '-t', pane])
})

test('the Codex hook finds its pane without TMUX_PANE, and attaches it as codex\'s', async () => {
  const call = join(dir, 'start.json')
  writeFileSync(call, JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: 's1', cwd: dir }))
  const hook = join(ROOT, 'adapters', 'codex', 'hook')
  // As Codex starts it: a child of the agent, here a shell, without TMUX in its environment.
  const pane = t(['new-window', '-d', '-P', '-F', '#{pane_id}', '-t', 'test', `sh -c 'env -u TMUX -u TMUX_PANE ${hook} < ${call}; sleep 600'`]).trim()
  const opt = (name: string) => t(['show-options', '-p', '-qv', '-t', pane, name]).trim()
  await until('the pane marked', () => opt('@ws-main') === '1')
  assert.equal(opt('@ws-var-agent'), 'codex')
  t(['kill-window', '-t', pane])
})

test('the Codex hook run by Codex\'s app server, apart from any pane: the TUI in the session\'s folder is found', async () => {
  const folder = mkdtempSync(join(dir, 'codex-'))
  // A stand-in for Codex's TUI: a process named codex, working in the folder, in a pane of the test server.
  const pane = t(['new-window', '-d', '-P', '-F', '#{pane_id}', '-t', 'test', '-c', folder, "bash -c 'exec -a codex sleep 600'"]).trim()
  const call = join(folder, 'start.json')
  writeFileSync(call, JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: 'daemon-1', cwd: folder }))
  const hook = join(ROOT, 'adapters', 'codex', 'hook')
  // As the app server runs it: no tmux in its environment, and no pane among its ancestors (an orphan).
  execFileSync('sh', ['-c', `env -u TMUX -u TMUX_PANE -u TMUX_WORKSPACE_SOCKET ${hook} < '${call}' > /dev/null 2>&1 &`])
  const opt = (name: string) => t(['show-options', '-p', '-qv', '-t', pane, name]).trim()
  await until('the TUI\'s pane marked', () => opt('@ws-main') === '1')
  assert.equal(opt('@ws-var-agent'), 'codex')
  // The line goes in once the call is done, after the pane is marked.
  const logged = new RegExp(`SessionStart source=startup pane ${pane} by tui -> attach`)
  const log = () => {
    try {
      return readFileSync(join(dir, 'tmux-workspace', 'codex', 'hook.log'), 'utf8')
    } catch {
      return ''
    }
  }
  await until('the call logged', () => logged.test(log()))
  // Kept for the session's next calls.
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'tmux-workspace', 'codex', 'daemon-1', 'pane.json'), 'utf8')).pane, pane)
  t(['kill-window', '-t', pane])
})

test('the Codex hook: git from a tool call, the end of a turn, the end of the session', () => {
  const pane = t(['new-window', '-d', '-P', '-F', '#{pane_id}', '-t', 'test', 'sleep 600']).trim()
  const env = { ...process.env, TMUX: '/test,1,0', TMUX_PANE: pane, XDG_STATE_HOME: dir }
  const call = (c: Record<string, unknown>) => handle({ session_id: 'cx-1', cwd: dir, ...c }, env, t)
  call({ hook_event_name: 'SessionStart', source: 'startup' })
  call({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'git commit -m x' } })
  assert.ok(panes(t, pane).some(p => p.block === 'log'), 'log shows on git.change')
  call({ hook_event_name: 'Stop' })
  call({ hook_event_name: 'SessionEnd' })
  assert.ok(panes(t, pane).every(p => p.block === ''), 'detached: the blocks are hidden')
  // Each call left a line: what came, the pane and how it was found, what was done.
  const lines = readFileSync(join(dir, 'tmux-workspace', 'codex', 'hook.log'), 'utf8').trim().split('\n')
  assert.match(lines.at(-1) ?? '', new RegExp(`SessionEnd pane ${pane} by env -> detach \\d+ms$`))
  assert.ok(lines.some(l => / PostToolUse Bash pane %\d+ by env -> event git\.change /.test(l)))
  t(['kill-window', '-t', pane])
})

test('detachAfter: for an agent that tells no end, the pane detaches once its process is gone', async () => {
  const pane = t(['new-window', '-d', '-P', '-F', '#{pane_id}', '-t', 'test', 'sleep 600']).trim()
  run(['attach', '--main', pane], t)
  const agent = spawn('sleep', ['1.5'], { stdio: 'ignore' })
  const env = { ...process.env, TMUX: '', TMUX_PANE: '' }
  detachAfter(agent.pid ?? 0, pane, env)
  // Once per pane and process: a second call leaves the first waiter be.
  const waiter = t(['show-options', '-p', '-qv', '-t', pane, '@ws-detach-after']).trim()
  detachAfter(agent.pid ?? 0, pane, env)
  assert.equal(t(['show-options', '-p', '-qv', '-t', pane, '@ws-detach-after']).trim(), waiter)
  assert.equal(t(['show-options', '-p', '-qv', '-t', pane, '@ws-main']).trim(), '1')
  await until('detached after the agent ended', () => t(['show-options', '-p', '-qv', '-t', pane, '@ws-main']).trim() === '', 8000)
  t(['kill-window', '-t', pane])
})

test('through its wrapper, the Antigravity hook answers agy first, then attaches, and detaches once agy ends', async () => {
  const pane = t(['new-window', '-d', '-P', '-F', '#{pane_id}', '-t', 'test', 'sleep 600']).trim()
  const call = join(dir, 'agy-start.json')
  writeFileSync(call, JSON.stringify({ hookEventName: 'SessionStart', conversationId: 'agy-wrapped', cwd: dir }))
  const hook = join(ROOT, 'adapters', 'antigravity', 'hook')
  const answer = join(dir, 'agy-answer')
  const env = { ...process.env, TMUX: '/test,1,0', TMUX_PANE: pane, XDG_STATE_HOME: dir }
  // A stand-in for agy: a process named agy that runs the hook as agy would, then stays until it is
  // ended (`; :` keeps bash from becoming the sleep, as it does with a last command).
  const agy = spawn('bash', ['-c', `exec -a agy bash -c "'${hook}' SessionStart < '${call}' > '${answer}'; sleep 60; :"`], { env, stdio: 'ignore', detached: true })
  const opt = (name: string) => t(['show-options', '-p', '-qv', '-t', pane, name]).trim()
  await until('the pane attached', () => opt('@ws-main') === '1')
  assert.equal(readFileSync(answer, 'utf8'), '{}\n')
  assert.equal(opt('@ws-var-agent'), 'antigravity')
  // The hook ran apart, with no ancestors of its own: it found agy among the ones handed over.
  await until('a waiter for agy', () => opt('@ws-detach-after') !== '')
  // agy and its sleep: the whole group.
  process.kill(-(agy.pid ?? 0), 'SIGKILL')
  await until('detached once agy ended', () => opt('@ws-main') === '', 8000)
  t(['kill-window', '-t', pane])
})

test('the Antigravity hook: attach on the start, git from run_command, the end of a turn', () => {
  const pane = t(['new-window', '-d', '-P', '-F', '#{pane_id}', '-t', 'test', 'sleep 600']).trim()
  const env = { ...process.env, TMUX: '/test,1,0', TMUX_PANE: pane, XDG_STATE_HOME: dir }
  const call = (event: string, c: Record<string, unknown> = {}) => agyHandle(event, { conversationId: 'agy-1', workspacePaths: [dir], ...c }, env, t)
  call('SessionStart')
  assert.equal(t(['show-options', '-p', '-qv', '-t', pane, '@ws-var-agent']).trim(), 'antigravity')
  call('PostToolUse', { toolCall: { name: 'run_command', args: { CommandLine: 'git commit -m x', Cwd: dir } } })
  assert.ok(panes(t, pane).some(p => p.block === 'log'), 'log shows on git.change')
  call('Stop', { terminationReason: 'model_stop', fullyIdle: true })
  const lines = readFileSync(join(dir, 'tmux-workspace', 'antigravity', 'hook.log'), 'utf8').trim().split('\n')
  // No agy here to wait for: the log says so.
  assert.ok(lines.some(l => new RegExp(`SessionStart pane ${pane} by env -> attach \\d+ms \\(no agy process to wait for\\)$`).test(l)), lines.join('\n'))
  assert.match(lines.at(-1) ?? '', / Stop pane %\d+ by env -> event turn\.end /)
  assert.equal(agyReply('Stop'), '{"decision":"stop"}')
  assert.equal(agyReply('PostToolUse'), '{}')
  t(['kill-window', '-t', pane])
})

test('attach and detach are written down for watch, with the agent and its folder', () => {
  const pane = t(['new-window', '-d', '-P', '-F', '#{pane_id}', '-c', dir, '-t', 'test', 'sleep 600']).trim()
  run(['attach', '--main', pane, '--agent', 'codex'], t)
  run(['detach', '--main', pane], t)
  const socket = t(['display-message', '-p', '#{socket_path}']).trim()
  const file = join(dir, 'tmux-workspace', 'events', `${socket.replace(/^\/+/, '').replace(/[^A-Za-z0-9_-]+/g, '_')}.jsonl`)
  // watch --path names that file: a plugin reads it there, not where it guesses.
  assert.equal(run(['watch', '--path'], t), file)
  const mine = readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l) as { kind: string; main: string; vars: Record<string, string> }).filter(r => r.main === pane)
  assert.deepEqual(mine.map(r => r.kind), ['attach', 'detach'])
  assert.equal(mine[0]?.vars.agent, 'codex')
  assert.equal(mine[0]?.vars.cwd, dir)
  t(['kill-window', '-t', pane])
})

test('a plugin\'s hook runs after the events it names, with its folder and the pane; a hook that fails does not fail the event', async () => {
  const root = join(dir, 'status-plugin')
  mkdirSync(root, { recursive: true })
  writeFileSync(join(root, 'workspace.toml'), '[plugin]\nname = "status"\n[[hook]]\non = ["turn.end", "attach"]\ncmd = "{root}/update {main} {event}"\n[[hook]]\non = ["turn.end"]\ncmd = "exit 3"\n')
  writeFileSync(join(root, 'update'), '#!/bin/sh\ntmux set-option -p -t "$1" @ws-badge "codex ● $2"\n', { mode: 0o755 })
  run(['plugin', 'add', root], t)
  try {
    const pane = t(['new-window', '-d', '-P', '-F', '#{pane_id}', '-t', 'test', 'sleep 600']).trim()
    run(['attach', '--main', pane], t)
    run(['event', 'turn.end', '--main', pane], t)
    let badge = ''
    for (let i = 0; i < 50 && !badge.includes('turn.end'); i++) {
      await new Promise(r => setTimeout(r, 100))
      badge = t(['show-options', '-p', '-qv', '-t', pane, '@ws-badge']).trim()
    }
    assert.equal(badge, 'codex ● turn.end')
    assert.match(t(['display-message', '-p', '-t', pane, '#{E:pane-border-format}']), /codex ● turn\.end/)
    t(['kill-window', '-t', pane])
  } finally {
    run(['plugin', 'remove', 'status'], t)
  }
})

test('unbind puts the look and the key back as they were', () => {
  assert.match(run(['unbind'], t), /back as they were/)
  assert.equal(opt('pane-border-status'), 'off')
  assert.equal(opt('pane-active-border-style'), activeBefore)
  assert.equal(opt('@ws-cli'), '')
  assert.throws(() => t(['list-keys', '-T', 'prefix', 'W']))
  // tmux's own mouse bindings are back.
  assert.match(t(['list-keys', '-T', 'root', 'MouseDrag1Border']), /resize-pane -M$/m)
  assert.match(t(['list-keys', '-T', 'root', 'MouseDown1Control7']), /break-pane -W/)
  assert.throws(() => t(['list-keys', '-T', 'root', 'DoubleClick1Border']))
  assert.throws(() => t(['list-keys', '-T', 'root', 'M-A']))
  assert.doesNotMatch(t(['show-hooks', '-g', 'window-resized']), /adapt/)
  assert.match(run(['unbind'], t), /nothing was bound/)
})

test('watch --path with no tmux server says so', () => {
  const none = runner({ ...process.env, TMUX_WORKSPACE_SOCKET: `ws-none-${process.pid}` })
  assert.throws(() => run(['watch', '--path'], none), /tmux display-message: .*(no server|error connecting)/)
})

test('attaches at once on one server bind in turn: none fails, and unbind brings the look back as it was', async () => {
  run(['unbind'], t)
  const look = () => ['pane-border-status', 'pane-border-lines', 'pane-active-border-style'].map(o => t(['show-options', '-gwv', o]).trim())
  const before = look()
  const panes = Array.from({ length: 6 }, () => t(['new-window', '-d', '-P', '-F', '#{pane_id}', '-t', 'test', 'sleep 600']).trim())
  for (let round = 0; round < 3; round++) {
    for (const p of panes) run(['detach', '--main', p], t)
    const failed = await Promise.all(
      panes.map(p => new Promise<string>(resolve => execFile(CLI, ['attach', '--main', p], { env: process.env }, (err, _out, stderr) => resolve(err ? `${p}: ${stderr.trim()}` : '')))),
    )
    assert.deepEqual(failed.filter(f => f !== ''), [], `round ${round + 1}`)
  }
  run(['unbind'], t)
  assert.deepEqual(look(), before)
  for (const p of panes) t(['kill-window', '-t', p])
})
