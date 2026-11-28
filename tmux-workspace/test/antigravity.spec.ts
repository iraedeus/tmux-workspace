import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { addHooks, isAgyTui, removeHooks, whatToDo } from '../adapters/antigravity/antigravity.ts'
import { installAntigravity, removeAntigravity } from '../adapters/antigravity/install.ts'

const HOOK = '/opt/tmux workspace/adapters/antigravity/hook'

test('its hooks are one named entry: the start, git from run_command, the end of a turn', () => {
  const file = addHooks({}, HOOK)
  const mine = file['tmux-workspace'] as Record<string, unknown[]>
  assert.deepEqual(Object.keys(mine).sort(), ['Notification', 'PostToolUse', 'SessionStart', 'Stop', 'UserPromptSubmit'])
  assert.deepEqual(mine.UserPromptSubmit, [{ type: 'command', command: `'${HOOK}' UserPromptSubmit`, timeout: 10 }])
  // The event goes as the command's argument: the input need not name it.
  assert.deepEqual(mine.SessionStart, [{ type: 'command', command: `'${HOOK}' SessionStart`, timeout: 10 }])
  assert.deepEqual(mine.PostToolUse, [{ matcher: '^run_command$', hooks: [{ type: 'command', command: `'${HOOK}' PostToolUse`, timeout: 10 }] }])
  const other = { 'my-linter': { PostToolUse: [] } }
  assert.deepEqual(removeHooks(addHooks(other, HOOK)), other)
})

test('what each call does', () => {
  const base = { conversationId: 'c1', workspacePaths: ['/r'] }
  assert.deepEqual(whatToDo('SessionStart', base), { kind: 'attach' })
  assert.deepEqual(whatToDo('Stop', { ...base, terminationReason: 'model_stop', fullyIdle: true }), { kind: 'event', name: 'turn.end' })
  assert.deepEqual(whatToDo('UserPromptSubmit', base), { kind: 'event', name: 'turn.start' })
  assert.deepEqual(whatToDo('Notification', base), { kind: 'event', name: 'agent.ask' })
  assert.deepEqual(whatToDo('PostToolUse', { ...base, toolCall: { name: 'run_command', args: { CommandLine: 'git commit -m x', Cwd: '/r' } } }), { kind: 'event', name: 'git.change' })
  assert.deepEqual(whatToDo('PostToolUse', { ...base, toolCall: { name: 'run_command', args: { CommandLine: 'npm test' } } }), { kind: 'nothing' })
  assert.deepEqual(whatToDo('PostToolUse', { ...base, toolCall: { name: 'view_file', args: {} } }), { kind: 'nothing' })
  // Its own name, when the CLI sends one, stands in for a missing argument.
  assert.deepEqual(whatToDo('', { ...base, hookEventName: 'SessionStart' }), { kind: 'attach' })
  assert.deepEqual(whatToDo('Mystery', base), { kind: 'nothing' })
})

test('agy\'s TUI is agy, not its ACP server or its daemons', () => {
  const p = (args: string[]) => ({ pid: 1, ppid: 0, args, cwd: '/', start: 0 })
  assert.equal(isAgyTui(p(['/home/u/.local/bin/agy'])), true)
  assert.equal(isAgyTui(p(['agy', '--model', 'x'])), true)
  for (const sub of ['acp', 'remote-control', 'mic-serve', 'mcp', 'plugin']) assert.equal(isAgyTui(p(['agy', sub])), false, sub)
  assert.equal(isAgyTui(p(['codex'])), false)
})

test('install adds its entry to ~/.gemini/config/hooks.json beside the others; remove takes it out', () => {
  const home = mkdtempSync(join(tmpdir(), 'tmux-workspace-agy-'))
  try {
    const env = { HOME: home }
    const path = join(home, '.gemini', 'config', 'hooks.json')
    assert.match(installAntigravity(env, '/w/adapters/antigravity/hook'), /added .*hooks\.json/)
    const mine = { 'safety-gate': { enabled: false, PreToolUse: [] } }
    writeFileSync(path, JSON.stringify({ ...mine, ...JSON.parse(readFileSync(path, 'utf8')) }))
    installAntigravity(env, '/w/adapters/antigravity/hook')
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(path, 'utf8'))).sort(), ['safety-gate', 'tmux-workspace'])
    removeAntigravity(env)
    assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), mine)
    writeFileSync(path, '[1')
    assert.throws(() => installAntigravity(env), /not a hooks file this can read/)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
