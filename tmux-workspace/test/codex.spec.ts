import assert from 'node:assert/strict'
import { test } from 'node:test'

import { addHooks, isCodexTui, isGitCommand, removeHooks, whatToDo } from '../adapters/codex/codex.ts'
import { pickTui, placeOf, tmuxOfAncestors } from '../adapters/lib/panes.ts'
import type { Proc } from '../adapters/lib/panes.ts'

const HOOK = '/opt/tmux workspace/adapters/codex/hook'

test('the hooks it adds: start, end, git from tool calls, a turn\'s start and end, a permission asked', () => {
  const file = addHooks({}, HOOK)
  assert.deepEqual(Object.keys(file.hooks ?? {}).sort(), ['PermissionRequest', 'PostToolUse', 'SessionEnd', 'SessionStart', 'Stop', 'UserPromptSubmit'])
  assert.equal(file.hooks?.UserPromptSubmit?.[0]?.hooks[0]?.async, true)
  assert.equal(file.hooks?.PermissionRequest?.[0]?.hooks[0]?.async, true)
  const start = file.hooks?.SessionStart?.[0]
  assert.equal(start?.matcher, 'startup|resume')
  assert.equal(start?.hooks[0]?.command, `'${HOOK}'`)
  // Its stdout would become the model's context: nothing waits on it.
  assert.equal(start?.hooks[0]?.async, true)
  // SessionEnd is always waited for, at most 3 s.
  assert.deepEqual(file.hooks?.SessionEnd?.[0]?.hooks[0], { type: 'command', command: `'${HOOK}'`, timeout: 3 })
  assert.equal(file.hooks?.PostToolUse?.[0]?.matcher, '^Bash$')
})

test('adding keeps the hooks already there, and adding again replaces its own', () => {
  const mine = { hooks: { PostToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'audit.sh' }] }] }, description: 'mine' }
  const once = addHooks(mine, HOOK)
  const twice = addHooks(once, '/new/place/adapters/codex/hook')
  assert.equal(twice.description, 'mine')
  assert.deepEqual(twice.hooks?.PostToolUse?.map(g => g.hooks[0]?.command), ['audit.sh', "/new/place/adapters/codex/hook"])
  assert.equal(twice.hooks?.SessionStart?.length, 1)
})

test('removing takes away its own hooks alone, and the events left empty', () => {
  const mine = { hooks: { PostToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'audit.sh' }] }] } }
  const back = removeHooks(addHooks(mine, HOOK))
  assert.deepEqual(back, mine)
  assert.deepEqual(removeHooks(addHooks({}, HOOK)), { hooks: {} })
})

test('a command that runs git, however it is written', () => {
  for (const c of ['git commit -m x', 'cd a && git status', 'FOO=1 git push', ['bash', '-lc', 'git log -1'], 'sudo git pull', '(git fetch)']) {
    assert.equal(isGitCommand(c), true, JSON.stringify(c))
  }
  for (const c of ['gitk', 'ls .git', 'echo digit', 'npm test', undefined, 5]) assert.equal(isGitCommand(c), false, JSON.stringify(c))
})

const proc = (p: Partial<Proc> & { pid: number }): Proc => ({ ppid: 1, args: [], cwd: '/', start: 0, ...p })

test('the agent\'s pane from the hook\'s ancestors: the first with TMUX_PANE', () => {
  const procs = new Map([
    [900, proc({ pid: 900, ppid: 800 })],
    [800, proc({ pid: 800, ppid: 200, tmux: '/tmp/tmux-1/default,5,0', pane: '%2' })],
    [200, proc({ pid: 200, ppid: 1, tmux: '/tmp/tmux-1/default,5,0', pane: '%9' })],
  ])
  assert.deepEqual(tmuxOfAncestors(900, procs), { tmux: '/tmp/tmux-1/default,5,0', pane: '%2' })
  assert.equal(tmuxOfAncestors(900, new Map([[900, proc({ pid: 900, ppid: 900 })]])), null)
})

test('the agent\'s pane from the Codex TUIs: the one in the session\'s folder; the newest on a start', () => {
  const tui = (pid: number, pane: string, cwd: string, start: number, args = ['/usr/bin/codex']) =>
    proc({ pid, args, cwd, start, tmux: '/tmp/tmux-1/default,5,0', pane })
  const daemon = proc({ pid: 5, args: ['/home/u/.codex/bin/codex', 'app-server', '--listen', 'unix://'], cwd: '/r', start: 1 })
  const one = [daemon, tui(10, '%1', '/r', 100), tui(11, '%2', '/other', 300)]
  const pickCodex = (procs: Proc[], cwd: string, isStart: boolean) => placeOf(pickTui(procs, cwd, isStart, isCodexTui) ?? undefined)
  assert.deepEqual(pickCodex(one, '/r', false), { tmux: '/tmp/tmux-1/default,5,0', pane: '%1' })
  const two = [...one, tui(12, '%3', '/r', 200, ['codex', '--model', 'x'])]
  // Two in the folder: only a session that is just starting can tell, by being the newest.
  assert.deepEqual(pickCodex(two, '/r', true), { tmux: '/tmp/tmux-1/default,5,0', pane: '%3' })
  assert.equal(pickCodex(two, '/r', false), null)
  // The daemon and the code-mode host are not TUIs; a codex outside tmux has no pane.
  assert.equal(pickCodex([daemon, proc({ pid: 6, args: ['codex-code-mode-host'], cwd: '/r' }), proc({ pid: 7, args: ['codex'], cwd: '/r' })], '/r', true), null)
})

test('what each hook does', () => {
  const base = { session_id: 's1', cwd: '/r' }
  assert.deepEqual(whatToDo({ ...base, hook_event_name: 'SessionStart', source: 'startup' }), { kind: 'attach' })
  assert.deepEqual(whatToDo({ ...base, hook_event_name: 'SessionStart', source: 'compact' }), { kind: 'nothing' })
  assert.deepEqual(whatToDo({ ...base, hook_event_name: 'SessionEnd' }), { kind: 'detach' })
  assert.deepEqual(whatToDo({ ...base, hook_event_name: 'Stop' }), { kind: 'event', name: 'turn.end' })
  assert.deepEqual(whatToDo({ ...base, hook_event_name: 'UserPromptSubmit', prompt: 'hi' }), { kind: 'event', name: 'turn.start' })
  assert.deepEqual(whatToDo({ ...base, hook_event_name: 'PermissionRequest', tool_name: 'Bash' }), { kind: 'event', name: 'agent.ask' })
  assert.deepEqual(whatToDo({ ...base, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'git commit -m x' } }), { kind: 'event', name: 'git.change' })
  assert.deepEqual(whatToDo({ ...base, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'ls' } }), { kind: 'nothing' })
  // There is no plan block: update_plan is nothing to the workspace.
  assert.deepEqual(whatToDo({ ...base, hook_event_name: 'PostToolUse', tool_name: 'update_plan', tool_input: { plan: [{ step: 'a', status: 'pending' }] } }), { kind: 'nothing' })
  assert.deepEqual(whatToDo({ hook_event_name: 'Mystery' }), { kind: 'nothing' })
})

test('install adds its hooks to Codex\'s hooks.json, keeping the others; remove takes them out', async () => {
  const { mkdtempSync, readFileSync, rmSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { installCodex, removeCodex } = await import('../adapters/codex/install.ts')
  const home = mkdtempSync(join(tmpdir(), 'tmux-workspace-codex-'))
  try {
    const env = { CODEX_HOME: home }
    const path = join(home, 'hooks.json')
    const mine = { hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'policy.py' }] }] } }
    writeFileSync(path, JSON.stringify(mine))
    assert.match(installCodex(env, '/w/adapters/codex/hook'), /run \/hooks and trust/)
    const after = JSON.parse(readFileSync(path, 'utf8'))
    assert.deepEqual(after.hooks.PreToolUse, mine.hooks.PreToolUse)
    assert.equal(after.hooks.SessionStart[0].hooks[0].command, '/w/adapters/codex/hook')
    removeCodex(env)
    assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), mine)
    writeFileSync(path, '{ not json')
    assert.throws(() => installCodex(env), /not a hooks file this can read/)
    assert.equal(readFileSync(path, 'utf8'), '{ not json')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test("hook.log keeps what the call's decision rests on: a start's source, an end's reason", async () => {
  const { mkdtempSync, readFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { handle } = await import('../adapters/codex/hook.ts')
  const state = mkdtempSync(join(tmpdir(), 'tmux-workspace-codex-log-'))
  try {
    // A pane on a server the stand-in answers for: nothing is attached, so detach does nothing.
    const env = { XDG_STATE_HOME: state, TMUX: '/none,1,0', TMUX_PANE: '%9', TMUX_WORKSPACE_CONFIG: join(state, 'none.toml') }
    handle({ hook_event_name: 'SessionStart', source: 'clear', session_id: 's1' }, env, () => '')
    handle({ hook_event_name: 'SessionEnd', reason: 'other', session_id: 's1' }, env, () => '')
    const lines = readFileSync(join(state, 'tmux-workspace', 'codex', 'hook.log'), 'utf8').trim().split('\n')
    assert.match(lines[0] ?? '', /^\S+ SessionStart source=clear pane - -> nothing \d+ms$/)
    assert.match(lines[1] ?? '', /^\S+ SessionEnd reason=other pane %9 by env -> detach \d+ms$/)
  } finally {
    rmSync(state, { recursive: true, force: true })
  }
})

test("a session's kept pane holds while the agent's TUI is in it: the same server and pane, the agent's program", async () => {
  const { isStillThere } = await import('../adapters/lib/panes.ts')
  const kept = { tmux: '/tmp/tmux-1000/default,4242,0', pane: '%7' }
  const proc = (args: string[], tmux?: string, pane?: string): Proc => ({ pid: 9, ppid: 1, args, cwd: '/w', start: 0, ...(tmux ? { tmux } : {}), ...(pane ? { pane } : {}) })
  assert.equal(isStillThere(kept, [proc(['codex'], kept.tmux, '%7')], isCodexTui), true)
  // tmux started again: the same socket and pane number, another server.
  assert.equal(isStillThere(kept, [proc(['codex'], '/tmp/tmux-1000/default,5151,0', '%7')], isCodexTui), false)
  // The pane is there, Codex is not: a shell, or another agent, in it now.
  assert.equal(isStillThere(kept, [proc(['zsh'], kept.tmux, '%7')], isCodexTui), false)
  assert.equal(isStillThere(kept, [], isCodexTui), false)
})

test("the end of a Codex session takes its folder away; a start takes away sessions a week old", async () => {
  const { mkdirSync, mkdtempSync, existsSync, rmSync, utimesSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { handle } = await import('../adapters/codex/hook.ts')
  const { pruneSessions } = await import('../adapters/lib/hookIo.ts')
  const state = mkdtempSync(join(tmpdir(), 'tmux-workspace-codex-sessions-'))
  try {
    const dir = join(state, 'tmux-workspace', 'codex')
    const session = (name: string, daysOld: number) => {
      mkdirSync(join(dir, name), { recursive: true })
      writeFileSync(join(dir, name, 'pane.json'), '{"tmux":"/x,1,0","pane":"%1"}')
      const at = new Date(Date.now() - daysOld * 86_400_000)
      utimesSync(join(dir, name), at, at)
    }
    session('ended', 0)
    const env = { XDG_STATE_HOME: state, TMUX: '/none,1,0', TMUX_PANE: '%9', TMUX_WORKSPACE_CONFIG: join(state, 'none.toml') }
    handle({ hook_event_name: 'SessionEnd', reason: 'other', session_id: 'ended' }, env, () => '')
    assert.equal(existsSync(join(dir, 'ended')), false)
    session('old', 8)
    session('fresh', 1)
    pruneSessions(dir, 7 * 86_400_000)
    assert.equal(existsSync(join(dir, 'old')), false)
    assert.equal(existsSync(join(dir, 'fresh')), true)
    assert.equal(existsSync(join(dir, 'hook.log')), true, 'the log stays')
  } finally {
    rmSync(state, { recursive: true, force: true })
  }
})
