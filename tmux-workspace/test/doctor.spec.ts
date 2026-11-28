import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import type { AgyFacts } from '../adapters/antigravity/adapter.ts'
import type { ClaudeFacts } from '../adapters/claude-code/adapter.ts'
import type { CodexFacts } from '../adapters/codex/adapter.ts'
import { ADAPTERS } from '../adapters/index.ts'
import { diagnose as diagnoseWith, gatherFacts, renderDoctor } from '../src/doctor.ts'
import type { Facts } from '../src/doctor.ts'
import type { Tmux } from '../src/tmux.ts'

const dir = mkdtempSync(join(tmpdir(), 'ws-doctor-'))
after(() => rmSync(dir, { recursive: true, force: true }))

const CLI = '/opt/ws/cli/tmux-workspace'
const CODEX_HOOK = '/opt/ws/adapters/codex/hook'
const AGY_HOOK = '/opt/ws/adapters/antigravity/hook'

type Agents = { 'claude-code': ClaudeFacts; codex: CodexFacts; antigravity: AgyFacts }

/** Everything well: the facts doctor would gather on a machine where all works. */
function good(): Facts & { agents: Agents } {
  return {
    version: '0.4.0',
    cli: CLI,
    tmux: 'tmux 3.8',
    node: '22.23.1',
    server: { socket: '/tmp/tmux-1000/default', boundCli: CLI },
    config: { path: '/home/me/.config/tmux-workspace/config.toml', blocks: ['git-map', 'agents-map'], warnings: [] },
    plugins: [{ name: 'git-map', version: '0.3.0', source: 'registry', root: '/p/git-map' }],
    agentVersions: {},
    agents: {
      'claude-code': { onPath: true, installed: '0.4.0' },
      codex: { present: true, hooksPath: '/home/me/.codex/hooks.json', hook: CODEX_HOOK, hooks: [`'${CODEX_HOOK}'`], log: ['2026-11-28T10:00:00.000Z SessionStart pane %3 by env -> attach 40ms'] },
      antigravity: { present: true, hooksPath: '/home/me/.gemini/config/hooks.json', hook: AGY_HOOK, hooks: [`'${AGY_HOOK}' SessionStart`], log: ['2026-11-28T10:00:00.000Z SessionStart pane %4 by env -> attach 30ms'] },
    },
  }
}

/** The good facts with one adapter's own changed: `patch` over them, or (whole) in their place. */
function agent<K extends keyof Agents>(name: K, patch: Partial<Agents[K]>, whole = false): Facts {
  const g = good()
  return { ...g, agents: { ...g.agents, [name]: whole ? patch : { ...g.agents[name], ...patch } } }
}

const diagnose = (f: Facts) => diagnoseWith(f, ADAPTERS)

const marks = (f: Facts) => diagnose(f).map(l => `${l.mark} ${l.text}`)
const find = (f: Facts, what: RegExp) => diagnose(f).find(l => what.test(l.text))

test('all well: every line is ok, and the report says so', () => {
  const lines = diagnose(good())
  assert.ok(lines.every(l => l.mark === 'ok'), marks(good()).join('\n'))
  const { text, failed } = renderDoctor(lines)
  assert.equal(failed, false)
  assert.match(text, /^✓ tmux 3\.8$/m)
  assert.match(text, /^✓ Codex: /m)
})

test('no tmux, or one too old, fails and says to get 3.8; an old Node fails too', () => {
  assert.equal(find({ ...good(), tmux: null }, /tmux/)?.mark, 'fail')
  const old = find({ ...good(), tmux: 'tmux 3.4' }, /tmux 3\.4/)
  assert.equal(old?.mark, 'fail')
  assert.match(old?.fix ?? '', /3\.8/)
  assert.equal(find({ ...good(), node: '20.11.0' }, /Node/)?.mark, 'fail')
  assert.equal(renderDoctor(diagnose({ ...good(), tmux: null })).failed, true)
})

test('a server it is not bound on, or bound from another copy, is a warning with the command to run', () => {
  const unbound = find({ ...good(), server: { socket: '/tmp/s', boundCli: '' } }, /not bound/)
  assert.equal(unbound?.mark, 'warn')
  assert.match(unbound?.fix ?? '', /tmux-workspace bind/)
  const other = find({ ...good(), server: { socket: '/tmp/s', boundCli: '/cache/tmux-workspace/0.3.0/cli/tmux-workspace' } }, /another copy/)
  assert.equal(other?.mark, 'warn')
  assert.match(other?.text ?? '', /\/cache\/tmux-workspace\/0\.3\.0/)
  assert.equal(find({ ...good(), server: null }, /no tmux server/)?.mark, 'warn')
})

test('a config that does not read fails; what it left out, and no plugins, are warnings', () => {
  assert.equal(find({ ...good(), config: { error: 'config.toml: [workspace].narrow: must be a whole number' } }, /narrow/)?.mark, 'fail')
  const left = { ...good(), config: { path: '/c.toml', blocks: [], warnings: ['plugin "x": no workspace.toml'] } }
  assert.equal(find(left, /no workspace\.toml/)?.mark, 'warn')
  const none = find({ ...good(), plugins: [] }, /no plugins/)
  assert.equal(none?.mark, 'warn')
  assert.match(none?.fix ?? '', /plugin add/)
})

test('Claude Code: installed is ok; on PATH without the plugin, a warning; no Claude Code, no line', () => {
  assert.equal(find(good(), /Claude Code/)?.mark, 'ok')
  const missing = find(agent('claude-code', { onPath: true }, true), /Claude Code/)
  assert.equal(missing?.mark, 'warn')
  assert.match(missing?.fix ?? '', /\/plugin install tmux-workspace@tmux-workspace/)
  assert.equal(find(agent('claude-code', { onPath: false }, true), /Claude Code/), undefined)
})

test('Codex: not installed, or its hooks run another copy, says to install', () => {
  const none = find(agent('codex', { hooks: [] }), /Codex/)
  assert.equal(none?.mark, 'warn')
  assert.match(none?.fix ?? '', /adapter install codex/)
  const other = find(agent('codex', { hooks: ["'/old/adapters/codex/hook'"] }), /Codex/)
  assert.match(other?.text ?? '', /\/old\/adapters\/codex\/hook/)
  assert.match(other?.fix ?? '', /adapter install codex/)
  assert.equal(find(agent('codex', { present: false, hooks: [] }), /Codex/), undefined)
})

test('Codex: hooks there but only SessionEnd ever ran: not trusted, or the app server has the old ones', () => {
  const log = ['2026-11-28T01:23:21.341Z SessionEnd pane %37 by session -> detach 38ms', '2026-11-28T01:23:21.353Z SessionEnd pane none by tui -> detach 54ms']
  const l = find(agent('codex', { log }), /Codex/)
  assert.equal(l?.mark, 'warn')
  assert.match(l?.text ?? '', /never SessionStart/)
  assert.match(l?.fix ?? '', /\/hooks/)
  assert.match(l?.fix ?? '', /codex app-server daemon restart/)
  const silent = find(agent('codex', { log: [] }), /Codex/)
  assert.match(silent?.text ?? '', /no hook has run/)
  // Codex starts its session with the first message, not when its window opens.
  assert.match(l?.fix ?? '', /^send Codex a message/)
  assert.match(silent?.fix ?? '', /send Codex a message/)
})

test('Codex: a start that found no pane, or failed, says so', () => {
  const nopane = find(agent('codex', { log: ['2026-11-28T10:00:00.000Z SessionStart pane none by tui -> attach 40ms'] }), /Codex/)
  assert.equal(nopane?.mark, 'warn')
  assert.match(nopane?.text ?? '', /found no tmux pane/)
  const failed = find(agent('codex', { log: ['2026-11-28T10:00:00.000Z SessionStart pane %3 by env -> attach 40ms error: tmux show-options: no server running'] }), /Codex/)
  assert.equal(failed?.mark, 'warn')
  assert.match(failed?.text ?? '', /no server running/)
})

test('Antigravity is told about the same way', () => {
  const none = find(agent('antigravity', { hooks: [] }), /Antigravity/)
  assert.match(none?.fix ?? '', /adapter install antigravity/)
  assert.match(find(agent('antigravity', { log: [] }), /Antigravity/)?.text ?? '', /no hook has run/)
})

test('gatherFacts reads the machine: hooks files, hook logs, the registry, a server that is not there', () => {
  const home = join(dir, 'home')
  const codexHome = join(home, '.codex')
  mkdirSync(codexHome, { recursive: true })
  writeFileSync(join(codexHome, 'hooks.json'), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: `'${CODEX_HOOK}'` }] }] } }))
  const state = join(home, '.local', 'state')
  mkdirSync(join(state, 'tmux-workspace', 'codex'), { recursive: true })
  writeFileSync(join(state, 'tmux-workspace', 'codex', 'hook.log'), '2026-11-28T01:23:21.341Z SessionEnd pane %37 by session -> detach 38ms\n')
  const env = { HOME: home, CODEX_HOME: codexHome, XDG_STATE_HOME: state, TMUX_WORKSPACE_CONFIG: join(home, 'none.toml'), PATH: '/nowhere' }
  const noServer: Tmux = () => {
    throw new Error('no server running on /tmp/tmux-1000/default')
  }
  // Installed from a marketplace of any name: the plugin is tmux-workspace.
  mkdirSync(join(home, '.claude', 'plugins'), { recursive: true })
  writeFileSync(
    join(home, '.claude', 'plugins', 'installed_plugins.json'),
    JSON.stringify({ plugins: { 'tmux-workspace-extra@x': [{ version: '9.9.9' }], 'tmux-workspace@elsewhere': [{ version: '0.9.0' }] } }),
  )
  const f = gatherFacts(env, noServer, ADAPTERS)
  const claude = f.agents['claude-code'] as ClaudeFacts
  const codex = f.agents.codex as CodexFacts
  const agy = f.agents.antigravity as AgyFacts
  assert.equal(claude.installed, '0.9.0')
  assert.equal(claude.id, 'tmux-workspace@elsewhere')
  assert.equal(f.server, null)
  assert.equal(codex.present, true)
  assert.deepEqual(codex.hooks, [`'${CODEX_HOOK}'`])
  assert.equal(codex.log.length, 1)
  assert.equal(agy.present, false)
  assert.deepEqual(f.plugins, [])
  assert.equal(claude.onPath, false)
  assert.match(f.node, /^\d+\.\d+/)
})

test('Claude Code with an older tmux-workspace than this copy says to update it', () => {
  const old = find(agent('claude-code', { onPath: true, installed: '0.1.0' }, true), /Claude Code/)
  assert.equal(old?.mark, 'warn')
  assert.match(old?.text ?? '', /0\.1\.0.*0\.4\.0/)
  assert.match(old?.fix ?? '', /\/plugin update tmux-workspace@tmux-workspace/)
  const elsewhere = find(agent('claude-code', { onPath: true, installed: '0.1.0', id: 'tmux-workspace@elsewhere' }, true), /Claude Code/)
  assert.match(elsewhere?.fix ?? '', /\/plugin update tmux-workspace@elsewhere/)
})

test("an agent at another minor version than tmux-workspace is checked with is a warning; another patch is not", () => {
  const tested = (name: string) => ADAPTERS.find(a => a.name === name)?.testedWith ?? ''
  const [major, minor, patch] = tested('codex').split('.').map(Number)
  const at = (v: string) => diagnose({ ...good(), agentVersions: { codex: v } }).filter(l => /checked with/.test(l.text))
  assert.deepEqual(at(`${major}.${minor}.${(patch ?? 0) + 1}`), [])
  const other = at(`${major}.${(minor ?? 0) + 1}.0`)
  assert.equal(other.length, 1)
  assert.equal(other[0]?.mark, 'warn')
  assert.equal(other[0]?.text, `Codex ${major}.${(minor ?? 0) + 1}.0: tmux-workspace is checked with ${tested('codex')}, and may not follow all it does`)
  assert.deepEqual(diagnose(good()).filter(l => /checked with/.test(l.text)), [], 'no version known: no line')
})

test('every adapter says which version of its agent it is checked with', () => {
  for (const a of ADAPTERS) assert.match(a.testedWith ?? '', /^\d+\.\d+\.\d+$/, a.name)
})
