// The adapters as the core sees them (src/kit.ts, Adapter): each one's
// description in its own folder, and the list adapters/index.ts gives.

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import { antigravity } from '../adapters/antigravity/adapter.ts'
import { claudeCode } from '../adapters/claude-code/adapter.ts'
import { codex } from '../adapters/codex/adapter.ts'
import { ADAPTERS } from '../adapters/index.ts'
import { run } from '../src/cli.ts'

const dir = mkdtempSync(join(tmpdir(), 'ws-adapters-'))
after(() => rmSync(dir, { recursive: true, force: true }))

const core = { version: '0.5.0', cli: '/opt/ws/cli/tmux-workspace' }

test('the list: Claude Code, Codex, Antigravity, each name and command once', () => {
  assert.deepEqual(ADAPTERS.map(a => a.name), ['claude-code', 'codex', 'antigravity'])
  assert.deepEqual(ADAPTERS.map(a => a.command), ['claude', 'codex', 'agy'])
  for (const a of ADAPTERS) assert.ok((a.install === undefined) !== (a.installHint === undefined), `${a.name}: install or a hint, one of them`)
})

test('a subcommand that is no session, each agent its own', () => {
  const cases: [typeof codex | typeof claudeCode | typeof antigravity, string[], boolean][] = [
    [codex, ['exec', 'hi'], true],
    [codex, ['login'], true],
    [codex, ['mcp', 'list'], true],
    [codex, ['--version'], true],
    [codex, ['resume'], false],
    [codex, ['-m', 'o3'], false],
    [codex, ['-p', 'hi'], false],
    [claudeCode, ['-p', 'hi'], true],
    [claudeCode, ['--model', 'x', '--print', 'hi'], true],
    [claudeCode, ['mcp', 'list'], true],
    [claudeCode, ['--continue'], false],
    [antigravity, ['-p', 'hi'], true],
    [antigravity, ['acp'], true],
    [antigravity, ['--continue'], false],
  ]
  for (const [a, args, is] of cases) assert.equal(a.isNoSession(args), is, `${a.command} ${args.join(' ')}`)
})

test("Claude Code's doctor lines: the version it has against this copy's, or not installed, or nothing without Claude Code", () => {
  const lines = (f: Parameters<typeof claudeCode.doctor.lines>[0]) => claudeCode.doctor.lines(f, core)
  assert.deepEqual(lines({ onPath: true, installed: '0.5.0', id: 'tmux-workspace@tmux-workspace' }), [{ mark: 'ok', text: 'Claude Code: tmux-workspace 0.5.0 installed' }])
  assert.deepEqual(lines({ onPath: true, installed: '0.4.0', id: 'tmux-workspace@claude-mods' }), [
    { mark: 'warn', text: 'Claude Code: tmux-workspace 0.4.0 installed, this copy is 0.5.0', fix: '/plugin update tmux-workspace@claude-mods, at a Claude Code prompt' },
  ])
  assert.deepEqual(lines({ onPath: true }), [{ mark: 'warn', text: 'Claude Code: the tmux-workspace plugin is not installed', fix: '/plugin install tmux-workspace@tmux-workspace, at a Claude Code prompt' }])
  assert.deepEqual(lines({ onPath: false }), [])
})

test("Claude Code's doctor finds the plugin from whichever marketplace", () => {
  const home = join(dir, 'claude-home')
  mkdirSync(join(home, '.claude', 'plugins'), { recursive: true })
  writeFileSync(join(home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'tmux-workspace@a-fork': [{ version: '0.4.1' }] } }))
  assert.deepEqual(claudeCode.doctor.gather({ HOME: home, PATH: '' }), { onPath: false, installed: '0.4.1', id: 'tmux-workspace@a-fork' })
})

test("the hook adapters' doctor lines: not installed, another copy's, fine; nothing without the agent or its hooks", () => {
  const hook = '/opt/ws/adapters/codex/hook'
  const base = { present: true, hooksPath: '/home/me/.codex/hooks.json', hook, hooks: [`'${hook}'`], log: ['2026-11-28T10:00:00.000Z SessionStart pane %3 by env -> attach 40ms'] }
  assert.deepEqual(codex.doctor.lines(base, core), [{ mark: 'ok', text: 'Codex: hooks run; the last start attached %3 (2026-11-28T10:00:00.000Z)' }])
  assert.match(codex.doctor.lines({ ...base, hooks: [] }, core)[0]?.fix ?? '', /^tmux-workspace adapter install codex$/)
  assert.match(codex.doctor.lines({ ...base, hooks: ["'/old/adapters/codex/hook'"] }, core)[0]?.text ?? '', /its hooks run \/old\/adapters\/codex\/hook, not this copy's/)
  assert.deepEqual(codex.doctor.lines({ ...base, present: false, hooks: [] }, core), [])
  const agyHook = '/opt/ws/adapters/antigravity/hook'
  const agy = { ...base, hook: agyHook, hooksPath: '/home/me/.gemini/config/hooks.json', hooks: [`'${agyHook}' SessionStart`] }
  assert.equal(antigravity.doctor.lines(agy, core)[0]?.mark, 'ok')
  assert.match(antigravity.doctor.lines({ ...agy, log: [] }, core)[0]?.text ?? '', /^Antigravity: no hook has run yet/)
})

test("the hook adapters' doctor reads their hooks file and their hook log", () => {
  const home = join(dir, 'gather-home')
  const env = { HOME: home, CODEX_HOME: join(home, '.codex'), XDG_STATE_HOME: join(home, 'state'), PATH: '' }
  assert.deepEqual(codex.doctor.gather(env), { present: false, hooksPath: join(home, '.codex', 'hooks.json'), hooks: [], log: [], hook: codex.doctor.gather(env).hook })
  codex.install?.(env)
  mkdirSync(join(home, 'state', 'tmux-workspace', 'codex'), { recursive: true })
  writeFileSync(join(home, 'state', 'tmux-workspace', 'codex', 'hook.log'), 'a line\n\n')
  const f = codex.doctor.gather(env)
  assert.equal(f.present, true)
  assert.deepEqual(f.hooks, [f.hook])
  assert.deepEqual(f.log, ['a line'])
  writeFileSync(join(home, '.codex', 'hooks.json'), 'not json')
  assert.deepEqual(codex.doctor.gather(env).hooks, [])
})

test("setup's step: the file, whether it is in, and the file without the adapter's part", () => {
  for (const a of [codex, antigravity]) {
    const home = join(dir, `setup-${a.name}`)
    const env = { HOME: home, CODEX_HOME: join(home, '.codex'), PATH: '' }
    const path = a.setup?.path(env) ?? ''
    assert.equal(a.setup?.isInstalled(env), false)
    mkdirSync(join(path, '..'), { recursive: true })
    const theirs = a === codex ? { hooks: { Stop: [{ hooks: [{ type: 'command', command: '/their/hook' }] }] } } : { theirs: { Stop: [{ type: 'command', command: '/their/hook' }] } }
    writeFileSync(path, JSON.stringify(theirs))
    a.install?.(env)
    assert.equal(a.setup?.isInstalled(env), true)
    assert.match(a.setup?.question(env) ?? '', new RegExp(`${a.label}.* is here: add the workspace's .* to ${path.replaceAll('.', '\\.')}\\?$`))
    assert.deepEqual(JSON.parse(a.setup?.takeOut(path) ?? ''), theirs)
    assert.match(readFileSync(path, 'utf8'), /tmux-workspace|adapters/)
  }
})

test('adapter install|remove takes the adapter from the list; without the list it fails, and says why', () => {
  const t = () => ''
  assert.throws(() => run(['adapter', 'install', 'codex'], t), /adapter needs the adapters/)
  assert.match(run(['adapter', 'install', 'claude-code'], t, ADAPTERS), /^Claude Code's adapter is this plugin's mod: \/plugin install tmux-workspace@tmux-workspace/)
  assert.throws(() => run(['adapter', 'install', 'aider'], t, ADAPTERS), /an adapter: codex, antigravity \(not "aider"\)/)
  assert.throws(() => run(['adapter', 'frob', 'codex'], t, ADAPTERS), /install or remove, not "frob"/)
  assert.equal(run(['adapter', 'remove', 'codex'], t, [{ ...codex, remove: () => 'taken out' }]), 'taken out')
})

test('the help names the adapters adapter install puts in place; without the list, a placeholder', () => {
  const t = () => ''
  assert.match(run(['help'], t, ADAPTERS), /adapter install\|remove codex\|antigravity\n.*\n {22}take them out \(Codex: \$CODEX_HOME, default ~\/\.codex;\n {22}Antigravity: ~\/\.gemini\/config\)\n/)
  assert.match(run(['help'], t), /adapter install\|remove <adapter>\n.*\n {22}take them out\n/)
})

test("doctor reads hook.log's lines with the call's fields and without", () => {
  const hook = '/opt/ws/adapters/codex/hook'
  const base = { present: true, hooksPath: '/h/hooks.json', hook, hooks: [`'${hook}'`] }
  for (const start of ['2026-11-28T10:00:00.000Z SessionStart pane %3 by env -> attach 40ms', '2026-11-28T10:00:00.000Z SessionStart source=startup pane %3 by env -> attach 40ms', '2026-11-28T10:00:00.000Z SessionStart Bash source=startup reason=x pane %3 by env -> attach 40ms']) {
    assert.equal(codex.doctor.lines({ ...base, log: [start] }, core)[0]?.text, 'Codex: hooks run; the last start attached %3 (2026-11-28T10:00:00.000Z)', start)
  }
  const failed = '2026-11-28T10:00:00.000Z SessionStart source=resume pane %3 by session -> attach 40ms error: no server'
  assert.equal(codex.doctor.lines({ ...base, log: [failed] }, core)[0]?.text, 'Codex: the last start failed: no server')
})
