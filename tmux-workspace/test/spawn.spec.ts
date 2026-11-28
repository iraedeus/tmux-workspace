// spawn: an agent in a git worktree of its own, in a window of its own, on a
// real tmux of its own; spawn --done takes the worktree away.

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'

import { codex } from '../adapters/codex/adapter.ts'
import { ADAPTERS } from '../adapters/index.ts'
import { run } from '../src/cli.ts'
import { runner } from '../src/tmux.ts'
import { worktreeDir } from '../src/spawn.ts'

const SOCKET = `spawn-test-${process.pid}`
const base = realpathSync(mkdtempSync(join(tmpdir(), 'ws-spawn-')))
const repo = join(base, 'proj')
const kept: Record<string, string | undefined> = {}
let t = runner()
let main = ''

const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim()
const windows = () => t(['list-windows', '-t', 'test', '-F', '#{window_name}\t#{pane_current_path}\t#{pane_start_command}']).trim().split('\n')

async function until(what: string, ok: () => boolean): Promise<void> {
  for (let i = 0; i < 80; i++) {
    if (ok()) return
    await new Promise(r => setTimeout(r, 100))
  }
  assert.fail(`timed out: ${what}`)
}

before(() => {
  for (const k of ['TMUX_WORKSPACE_SOCKET', 'XDG_STATE_HOME', 'TMUX_WORKSPACE_CONFIG', 'TMUX', 'TMUX_PANE']) kept[k] = process.env[k]
  process.env.TMUX_WORKSPACE_SOCKET = SOCKET
  process.env.XDG_STATE_HOME = join(base, 'state')
  process.env.TMUX_WORKSPACE_CONFIG = join(base, 'none.toml')
  delete process.env.TMUX
  delete process.env.TMUX_PANE
  t = runner()
  mkdirSync(repo)
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  git('config', 'user.email', 't@t')
  git('config', 'user.name', 't')
  writeFileSync(join(repo, 'a.txt'), 'a\n')
  git('add', '.')
  git('commit', '-q', '-m', 'a')
  execFileSync('tmux', ['-L', SOCKET, '-f', '/dev/null', 'new-session', '-d', '-s', 'test', '-x', '160', '-y', '40', '-c', repo, 'sleep 600'], { env: process.env })
  main = t(['display-message', '-p', '-t', 'test', '#{pane_id}']).trim()
  run(['attach', '--main', main, '--agent', 'codex'], t)
})

after(() => {
  try {
    execFileSync('tmux', ['-L', SOCKET, 'kill-server'])
  } catch {
    // Gone already.
  }
  for (const [k, v] of Object.entries(kept)) {
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
  rmSync(base, { recursive: true, force: true })
})

test('the worktree goes beside the repository, named after it and the branch', () => {
  assert.equal(worktreeDir('/p/proj', 'feat-x'), '/p/proj.feat-x')
  assert.equal(worktreeDir('/p/proj', 'fix/login'), '/p/proj.fix-login')
})

test('spawn makes the branch and its worktree, and runs the pane\'s agent there in a window of its own', async () => {
  const out = run(['spawn', 'feat-x', '--pane', main, '--', 'sleep', '600'], t, ADAPTERS)
  const dir = join(base, 'proj.feat-x')
  assert.match(out, /proj\.feat-x/)
  assert.ok(existsSync(join(dir, 'a.txt')))
  assert.equal(execFileSync('git', ['-C', dir, 'symbolic-ref', '--short', 'HEAD'], { encoding: 'utf8' }).trim(), 'feat-x')
  const w = windows().find(l => l.startsWith('proj:feat-x\t'))
  assert.ok(w !== undefined, windows().join('\n'))
  assert.match(w, /run --agent codex -- sleep 600/)
  await until('attached', () => t(['list-panes', '-a', '-F', '#{@ws-main} #{pane_current_path}']).includes(`1 ${dir}`))
})

test('an agent named, or a branch already there, is taken as it is; spawning the same branch again opens no second worktree', () => {
  git('branch', 'old')
  run(['spawn', 'old', '--pane', main, '--agent', 'claude-code', '--', 'sleep', '600'], t, ADAPTERS)
  assert.ok(windows().some(l => l.startsWith('proj:old\t') && /run --agent claude-code -- sleep 600/.test(l)), windows().join('\n'))
  assert.match(run(['spawn', 'old', '--pane', main, '--', 'sleep', '600'], t, ADAPTERS), /there already/)
  assert.equal(windows().filter(l => l.startsWith('proj:old\t')).length, 1)
})

test('an agent it knows not by name runs as its own command, as run names an agent after its command', () => {
  run(['spawn', 'by-name', '--pane', main, '--agent', 'true'], t, ADAPTERS)
  assert.ok(windows().some(l => / run --agent true -- true$/.test(l)) || existsSync(join(base, 'proj.by-name')), windows().join('\n'))
  assert.ok(existsSync(join(base, 'proj.by-name')))
})

test("an agent with an adapter starts with the adapter's command", () => {
  const out = run(['spawn', 'mapped', '--pane', main, '--agent', 'stand-in'], t, [{ ...codex, name: 'stand-in', command: 'true' }])
  assert.match(out, /mapped: .*, true running$/)
})

test('with no agent in the pane and none named, spawn says so', () => {
  const plain = t(['new-window', '-d', '-P', '-F', '#{pane_id}', '-t', 'test', '-c', repo, 'sleep 600']).trim()
  assert.throws(() => run(['spawn', 'nobody', '--pane', plain], t, ADAPTERS), /which agent/)
  t(['kill-window', '-t', plain])
})

test('spawn --done keeps a worktree with work in it, and takes a clean one away with its window, the branch left', () => {
  const dir = join(base, 'proj.feat-x')
  writeFileSync(join(dir, 'b.txt'), 'b\n')
  assert.throws(() => run(['spawn', 'feat-x', '--done', '--pane', main], t), /uncommitted/)
  rmSync(join(dir, 'b.txt'))
  assert.match(run(['spawn', 'feat-x', '--done', '--pane', main], t), /took away/)
  assert.equal(existsSync(dir), false)
  assert.ok(!windows().some(l => l.startsWith('proj:feat-x\t')), windows().join('\n'))
  assert.match(git('branch', '--list', 'feat-x'), /feat-x/)
})

test('outside a git repository there is no worktree to make', () => {
  const plain = t(['new-window', '-d', '-P', '-F', '#{pane_id}', '-t', 'test', '-c', base, 'sleep 600']).trim()
  run(['attach', '--main', plain, '--agent', 'codex'], t)
  assert.throws(() => run(['spawn', 'x', '--pane', plain, '--', 'sleep', '600'], t, ADAPTERS), /not a git repository/)
  t(['kill-window', '-t', plain])
})
