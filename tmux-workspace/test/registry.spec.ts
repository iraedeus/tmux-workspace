import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'

import { run } from '../src/cli.ts'
import { loadConfig } from '../src/load.ts'
import { addPlugin, readRegistry, registryPath, removePlugin } from '../src/registry.ts'
import type { Tmux } from '../src/workspace.ts'

const dir = mkdtempSync(join(tmpdir(), 'ws-registry-'))
const kept: Record<string, string | undefined> = {}

before(() => {
  for (const k of ['XDG_STATE_HOME', 'TMUX_WORKSPACE_CONFIG']) kept[k] = process.env[k]
  process.env.XDG_STATE_HOME = join(dir, 'state')
  process.env.TMUX_WORKSPACE_CONFIG = join(dir, 'config.toml')
})

after(() => {
  for (const [k, v] of Object.entries(kept)) {
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
  rmSync(dir, { recursive: true, force: true })
})

function plugin(name: string, block: string, key: string, version = '1.0.0'): string {
  const root = join(dir, 'plugins', `${name}-${version}`)
  mkdirSync(root, { recursive: true })
  writeFileSync(join(root, 'workspace.toml'), `[plugin]\nname = "${name}"\nversion = "${version}"\n[[block]]\nname = "${block}"\ncmd = "{root}/run"\nkey = "${key}"\n`)
  return root
}

/** No tmux server: what the workspace would bind is not asked for. */
const noServer: Tmux = () => {
  throw new Error('no server running')
}

test('plugin add keeps the folder in the registry; its blocks join the config', () => {
  const root = plugin('lint', 'lint', 'l')
  assert.match(run(['plugin', 'add', root], noServer), /^added plugin "lint" 1\.0\.0: block lint$/)
  assert.deepEqual(readRegistry(registryPath()), [{ name: 'lint', root }])
  const { config } = loadConfig()
  assert.deepEqual(
    config.blocks.filter(b => b.plugin === 'lint').map(b => [b.name, b.key, b.root]),
    [['lint', 'l', root]],
  )
})

test('adding the same folder again changes nothing; a new folder of the plugin replaces the old', () => {
  const old = join(dir, 'plugins', 'lint-1.0.0')
  assert.match(run(['plugin', 'add', old], noServer), /^plugin "lint" 1\.0\.0 is added already$/)
  const next = plugin('lint', 'lint', 'l', '1.1.0')
  assert.match(run(['plugin', 'add', next], noServer), /^replaced plugin "lint" .*lint-1\.0\.0 with 1\.1\.0: block lint$/)
  assert.deepEqual(readRegistry(registryPath()), [{ name: 'lint', root: next }])
})

test('a folder without a good manifest is refused, and the registry stays as it was', () => {
  const bad = join(dir, 'bad')
  mkdirSync(bad)
  writeFileSync(join(bad, 'workspace.toml'), '[plugin]\nname = "bad"\napi = 7')
  assert.throws(() => run(['plugin', 'add', bad], noServer), /needs api 7/)
  assert.throws(() => run(['plugin', 'add', join(dir, 'nowhere')], noServer), /no workspace\.toml/)
  assert.deepEqual(readRegistry(registryPath()).map(e => e.name), ['lint'])
})

test('a plugin of a bundled one\'s name, from the registry, takes its place', () => {
  const mine = plugin('agents-map', 'agents-map', 'a', '9.0.0')
  run(['plugin', 'add', mine], noServer)
  const { config } = loadConfig()
  assert.deepEqual(config.blocks.filter(b => b.name === 'agents-map').map(b => b.root), [mine])
  run(['plugin', 'remove', 'agents-map'], noServer)
})

test('plugins named in the config come last, and win over the registry\'s', () => {
  const mine = plugin('lint', 'lint', 'l', '2.0.0')
  writeFileSync(process.env.TMUX_WORKSPACE_CONFIG ?? '', `[[plugin]]\npath = "${mine}"\n`)
  try {
    const { config } = loadConfig()
    assert.deepEqual(config.blocks.filter(b => b.name === 'lint').map(b => b.root), [mine])
    const list = run(['plugin', 'list'], noServer)
    assert.match(list, /^lint +2\.0\.0 +config +.*lint-2\.0\.0$/m)
    assert.match(list, /^agents-map +bundled +/m)
  } finally {
    rmSync(process.env.TMUX_WORKSPACE_CONFIG ?? '')
  }
})

test('a registered folder that is gone is a warning in check and list, not an error', () => {
  const gone = plugin('gone', 'gone', 'o')
  run(['plugin', 'add', gone], noServer)
  rmSync(gone, { recursive: true })
  assert.match(run(['check'], noServer), /left out:\n.*gone-1\.0\.0: no workspace\.toml/)
  assert.match(run(['plugin', 'list'], noServer), /left out:\n.*gone-1\.0\.0: no workspace\.toml/)
  assert.match(run(['plugin', 'remove', 'gone'], noServer), /^removed plugin "gone"$/)
  assert.match(run(['plugin', 'remove', 'gone'], noServer), /^no plugin "gone" in the registry$/)
})

test('with the workspace bound on the tmux server, a change binds it again', () => {
  const calls: string[][] = []
  const bound: Tmux = args => {
    calls.push([...args])
    if (args[0] === 'show-options' && args.includes('@ws-cli')) return '/x/tmux-workspace\n'
    if (args[0] === 'display-message') return '3.8\n'
    return ''
  }
  run(['plugin', 'add', plugin('fmt', 'fmt', 'f')], bound)
  assert.ok(calls.some(c => c[0] === 'bind-key' && c.join(' ').includes('toggle fmt')), 'binds the new block\'s key')
  calls.length = 0
  run(['plugin', 'add', join(dir, 'plugins', 'fmt-1.0.0')], bound)
  assert.ok(!calls.some(c => c[0] === 'bind-key'), 'nothing changed: nothing bound')
  run(['plugin', 'remove', 'fmt'], bound)
  assert.ok(calls.some(c => c[0] === 'bind-key'))
})

test('the registry is written whole, so a reader never sees half of it', () => {
  addPlugin(registryPath(), plugin('a1', 'a1', 'u'))
  addPlugin(registryPath(), plugin('a2', 'a2', 'v'))
  const text = readFileSync(registryPath(), 'utf8')
  assert.deepEqual(JSON.parse(text).version, 1)
  assert.equal(removePlugin(registryPath(), 'a1'), true)
  assert.deepEqual(readRegistry(registryPath()).filter(e => e.name.startsWith('a')).map(e => e.name), ['a2'])
})
