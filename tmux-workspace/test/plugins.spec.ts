import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import { run } from '../src/cli.ts'
import { buildConfig, ConfigError } from '../src/config.ts'
import { loadConfig } from '../src/load.ts'
import { loadPlugins, parseManifest, PluginError } from '../src/plugins.ts'
import type { Plugin } from '../src/plugins.ts'
import { parseToml } from '../src/toml.ts'

const dir = mkdtempSync(join(tmpdir(), 'ws-plugins-'))
after(() => rmSync(dir, { recursive: true, force: true }))

const GITMAP = `
[plugin]
name = "git-map"
version = "0.3.0"
api = 1

[[block]]
name = "git-map"
cmd = "{root}/blocks/gitmap --cwd {cwd}"
key = "g"
size = "35%"
order = 10
`

function plugin(text: string, root = '/p/git-map'): Plugin {
  return parseManifest(text, root, `${root}/workspace.toml`)
}

test('a manifest names the plugin and its blocks; {root} is its folder', () => {
  const p = plugin(GITMAP)
  assert.equal(p.name, 'git-map')
  assert.equal(p.version, '0.3.0')
  assert.equal(p.root, '/p/git-map')
  const { config } = buildConfig([p], [])
  assert.deepEqual(
    config.blocks.map(b => [b.name, b.key, b.root, b.plugin, b.order]),
    [['git-map', 'g', '/p/git-map', 'git-map', 10]],
  )
})

test('a bad manifest is an error naming the file and the key', () => {
  const cases: [string, RegExp][] = [
    ['[[block]]\nname = "a"\ncmd = "x"', /workspace\.toml: \[plugin\]\.name: is missing/],
    ['[plugin]\nname = "a"\napi = 2', /\[plugin\]\.api: needs plugin API 2; this tmux-workspace speaks 1: update tmux-workspace/],
    ['[plugin]\nname = "a"\napi = 0', /\[plugin\]\.api: is written for plugin API 0, which this tmux-workspace no longer speaks \(it speaks 1\): update the plugin/],
    ['[plugin]\nname = "a b"', /\[plugin\]\.name: may hold letters, digits, - and _ only/],
    ['[plugin]\nname = "a"\nhomepage = "x"', /\[plugin\]\.homepage: is not a setting/],
    ['[plugin]\nname = "a"\n[[block]]\nname = "a"', /\[\[block\]\] "a"\.cmd: is missing/],
    ['[plugin]\nname = "a"\n[[block]]\nname = "a"\ncmd = "x"\nenabled = false', /\[\[block\]\] "a"\.enabled: is not a setting/],
    ['[plugin]\nname = "a"\n[[layout]]\nname = "l"\nblocks = []', /manifest\.layout: is not a setting/],
  ]
  for (const [text, message] of cases) {
    assert.throws(() => plugin(text), (err: unknown) => err instanceof PluginError && message.test(err.message), text)
  }
})

test('the config changes only the fields it names of a plugin\'s block, and may turn it off', () => {
  const p = plugin(GITMAP)
  const { config } = buildConfig([p], [parseToml('[[block]]\nname = "git-map"\nplace = "left"\nkey = "j"')])
  const b = config.blocks[0]
  assert.equal(b?.place, 'left')
  assert.equal(b?.key, 'j')
  assert.equal(b?.cmd, '{root}/blocks/gitmap --cwd {cwd}')
  assert.deepEqual(b?.size, { value: 35, isPercent: true })
  assert.deepEqual(buildConfig([p], [parseToml('[[block]]\nname = "git-map"\nenabled = false')]).config.blocks, [])
})

test('layers go in order: the default config, then the person\'s; layouts in a layer replace the ones before', () => {
  const p = plugin(GITMAP)
  const defaults = parseToml('[workspace]\nnarrow = 90\n[[block]]\nname = "git-map"\nplace = "left"\n[[layout]]\nname = "git"\nblocks = ["git-map"]')
  const mine = parseToml('[workspace]\nkey = "Q"\n[[block]]\nname = "git-map"\nsize = 40\n[[layout]]\nname = "none"\nblocks = []')
  const { config } = buildConfig([p], [defaults, mine])
  assert.equal(config.look.key, 'Q')
  assert.equal(config.look.narrow, 90)
  assert.equal(config.blocks[0]?.place, 'left')
  assert.deepEqual(config.blocks[0]?.size, { value: 40, isPercent: false })
  assert.deepEqual(config.layouts, [{ name: 'none', key: '1', blocks: [] }])
  assert.deepEqual(buildConfig([p], [defaults, parseToml('')]).config.layouts, [{ name: 'git', key: '1', blocks: ['git-map'] }])
})

test('a block of the config\'s own needs its command; it has no {root}', () => {
  const { config } = buildConfig([], [parseToml('[[block]]\nname = "lazygit"\ncmd = "lazygit"\nkey = "l"')])
  assert.deepEqual(config.blocks.map(b => [b.name, b.root, b.plugin]), [['lazygit', undefined, undefined]])
  assert.throws(() => buildConfig([], [parseToml('[[block]]\nname = "lazygit"\nkey = "l"')]), (err: unknown) => err instanceof ConfigError && /\.cmd: is missing/.test(err.message))
})

test('blocks go in their order, then as they came', () => {
  const a = plugin('[plugin]\nname = "a"\n[[block]]\nname = "late"\ncmd = "x"\n[[block]]\nname = "early"\ncmd = "y"\norder = 5', '/p/a')
  const { config } = buildConfig([a], [parseToml('[[block]]\nname = "mine"\ncmd = "z"\norder = 7')])
  assert.deepEqual(config.blocks.map(b => b.name), ['early', 'mine', 'late'])
})

test('two plugins that clash are warned about: the second block of a name is left out, the second key dropped', () => {
  const a = plugin('[plugin]\nname = "a"\n[[block]]\nname = "log"\ncmd = "x"\nkey = "l"', '/p/a')
  const b = plugin('[plugin]\nname = "b"\n[[block]]\nname = "log"\ncmd = "y"\n[[block]]\nname = "lint"\ncmd = "z"\nkey = "l"', '/p/b')
  const { config, warnings } = buildConfig([a, b], [])
  assert.deepEqual(config.blocks.map(x => [x.name, x.plugin, x.key]), [['log', 'a', 'l'], ['lint', 'b', undefined]])
  assert.deepEqual(warnings, [
    'plugin "b" (/p/b/workspace.toml): block "log" is plugin "a"\'s already; left out',
    'plugin "b" (/p/b/workspace.toml): block "lint": key "l" is block "log"\'s; it has no key',
  ])
})

test('a key the config gives twice is still an error; a key the config gives wins over a plugin\'s', () => {
  const a = plugin('[plugin]\nname = "a"\n[[block]]\nname = "log"\ncmd = "x"\nkey = "l"', '/p/a')
  const { config, warnings } = buildConfig([a], [parseToml('[[block]]\nname = "lazygit"\ncmd = "lazygit"\nkey = "l"')])
  assert.deepEqual(config.blocks.map(x => [x.name, x.key]), [['log', undefined], ['lazygit', 'l']])
  assert.deepEqual(warnings, ['plugin "a" (/p/a/workspace.toml): block "log": key "l" is block "lazygit"\'s; it has no key'])
  assert.throws(
    () => buildConfig([], [parseToml('[[block]]\nname = "a"\ncmd = "x"\nkey = "g"\n[[block]]\nname = "b"\ncmd = "y"\nkey = "g"')]),
    (err: unknown) => err instanceof ConfigError && /"b"\.key: is taken/.test(err.message),
  )
})

test('a layout naming a block no plugin brings drops the name, with a warning', () => {
  const { config, warnings } = buildConfig([], [parseToml('[[layout]]\nname = "side"\nblocks = ["git-map"]')])
  assert.deepEqual(config.layouts, [{ name: 'side', key: '1', blocks: [] }])
  assert.deepEqual(warnings, ['[[layout]] "side": no block "git-map" (its plugin is not there); left out'])
})

test('a tmux-workspace takes every plugin API from its oldest to its newest; a manifest without api is written for the newest', () => {
  const speaks = { oldest: 2, newest: 3 }
  const manifest = (api: string) => parseManifest(`[plugin]\nname = "a"\n${api}`, '/p/a', '/p/a/workspace.toml', speaks)
  assert.equal(manifest('api = 2').name, 'a')
  assert.equal(manifest('api = 3').name, 'a')
  assert.equal(manifest('').name, 'a')
  assert.throws(() => manifest('api = 4'), /needs plugin API 4; this tmux-workspace speaks 2 to 3: update tmux-workspace/)
  assert.throws(() => manifest('api = 1'), /written for plugin API 1, which this tmux-workspace no longer speaks \(it speaks 2 to 3\): update the plugin/)
})

test('loadPlugins reads each folder\'s workspace.toml; a broken or missing one is a warning, not the end', () => {
  const good = join(dir, 'good')
  const bad = join(dir, 'bad')
  mkdirSync(good)
  mkdirSync(bad)
  writeFileSync(join(good, 'workspace.toml'), GITMAP)
  writeFileSync(join(bad, 'workspace.toml'), '[plugin]\nname = "bad"\napi = 9')
  const { plugins, warnings } = loadPlugins([good, bad, join(dir, 'gone')])
  assert.deepEqual(plugins.map(p => [p.name, p.root]), [['git-map', good]])
  assert.equal(warnings.length, 2)
  assert.match(warnings[0] ?? '', /bad\/workspace\.toml: \[plugin\]\.api: needs plugin API 9/)
  assert.match(warnings[1] ?? '', /gone: no workspace\.toml/)
})

test('a key a later layer gives wins over an earlier layer\'s, with a warning', () => {
  const defaults = parseToml('[[block]]\nname = "agents-map"\ncmd = "x"\nkey = "a"')
  const mine = parseToml('[[block]]\nname = "side"\ncmd = "y"\nkey = "a"')
  const { config, warnings } = buildConfig([], [defaults, mine])
  assert.deepEqual(config.blocks.map(b => [b.name, b.key]), [['agents-map', undefined], ['side', 'a']])
  assert.deepEqual(warnings, ['block "agents-map": key "a" is block "side"\'s; it has no key'])
})

test('loadConfig: the plugins, the default config, the person\'s over them; defaults = false stands alone', () => {
  const plugins = join(dir, 'found')
  mkdirSync(join(plugins, 'git-map'), { recursive: true })
  writeFileSync(join(plugins, 'git-map', 'workspace.toml'), GITMAP)
  const defaults = join(dir, 'default.toml')
  writeFileSync(defaults, '[workspace]\nnarrow = 90\n[[layout]]\nname = "git"\nblocks = ["git-map"]')
  const mine = join(dir, 'mine.toml')
  const where = { defaults }
  const withGitMap = `[[plugin]]\npath = "${join(plugins, 'git-map')}"\n`

  writeFileSync(mine, `${withGitMap}[[block]]\nname = "git-map"\nplace = "left"`)
  const layered = loadConfig({ XDG_STATE_HOME: join(dir, 'no-state'), TMUX_WORKSPACE_CONFIG: mine }, where)
  assert.equal(layered.path, mine)
  assert.equal(layered.config.look.narrow, 90)
  assert.deepEqual(layered.config.blocks.map(b => [b.name, b.place, b.root]), [['git-map', 'left', join(plugins, 'git-map')]])
  assert.deepEqual(layered.config.layouts.map(l => l.name), ['git'])

  writeFileSync(mine, `[workspace]\ndefaults = false\n${withGitMap}[[block]]\nname = "side"\ncmd = "sleep 1"`)
  const alone = loadConfig({ XDG_STATE_HOME: join(dir, 'no-state'), TMUX_WORKSPACE_CONFIG: mine }, where)
  assert.equal(alone.config.look.narrow, 110)
  assert.deepEqual(alone.config.blocks.map(b => b.name), ['git-map', 'side'])
  assert.deepEqual(alone.config.layouts, [])

  const none = loadConfig({ XDG_STATE_HOME: join(dir, 'no-state'), TMUX_WORKSPACE_CONFIG: join(dir, 'nowhere.toml') }, where)
  assert.equal(none.path, defaults)
  assert.deepEqual(none.config.blocks, [], 'no plugin of its own: no block')

  writeFileSync(mine, '[workspace]\nnarrow = "wide"')
  assert.throws(() => loadConfig({ XDG_STATE_HOME: join(dir, 'no-state'), TMUX_WORKSPACE_CONFIG: mine }, where), (err: unknown) => err instanceof ConfigError && err.message.startsWith(`${mine}: [workspace].narrow`))
})

test('init writes a short config of examples that changes nothing; check says what was left out', () => {
  const to = join(dir, 'init', 'config.toml')
  const before = process.env.TMUX_WORKSPACE_CONFIG
  const state = process.env.XDG_STATE_HOME
  process.env.TMUX_WORKSPACE_CONFIG = to
  process.env.XDG_STATE_HOME = join(dir, 'no-state')
  try {
    assert.match(run(['init']), /wrote .*init\/config\.toml/)
    const written = readFileSync(to, 'utf8')
    assert.ok(written.split('\n').length < 60, 'short')
    assert.match(written, /enabled = false/)
    assert.deepEqual(
      loadConfig().config.blocks.map(b => b.name),
      loadConfig({ XDG_STATE_HOME: join(dir, 'no-state'), TMUX_WORKSPACE_CONFIG: join(dir, 'nowhere.toml') }).config.blocks.map(b => b.name),
    )
    assert.match(run(['init']), /is there already: nothing written/)
    writeFileSync(to, '[[layout]]\nname = "gone"\nblocks = ["ghost"]')
    assert.match(run(['check']), /\n {2}\[\[layout\]\] "gone": no block "ghost"/)
  } finally {
    if (before === undefined) delete process.env.TMUX_WORKSPACE_CONFIG
    else process.env.TMUX_WORKSPACE_CONFIG = before
    if (state === undefined) delete process.env.XDG_STATE_HOME
    else process.env.XDG_STATE_HOME = state
  }
})

test('a plugin may hook events: each [[hook]] names the events and the command, run with {root}', () => {
  const p = plugin('[plugin]\nname = "status"\n[[hook]]\non = ["turn.start", "turn.end", "attach", "detach"]\ncmd = "{root}/update --main {main} --event {event}"', '/p/status')
  assert.deepEqual(p.hooks, [{ on: ['turn.start', 'turn.end', 'attach', 'detach'], cmd: '{root}/update --main {main} --event {event}' }])
  const { config } = buildConfig([p], [])
  assert.deepEqual(config.hooks, [{ plugin: 'status', root: '/p/status', on: ['turn.start', 'turn.end', 'attach', 'detach'], cmd: '{root}/update --main {main} --event {event}' }])
  assert.deepEqual(config.blocks, [], 'a plugin may bring hooks and no block')
})

test('a hook that does not read is an error in the manifest', () => {
  const cases: [string, RegExp][] = [
    ['[plugin]\nname = "a"\n[[hook]]\non = ["turn.end"]', /\[\[hook\]\] 1\.cmd: is missing/],
    ['[plugin]\nname = "a"\n[[hook]]\ncmd = "x"', /\[\[hook\]\] 1\.on: is missing/],
    ['[plugin]\nname = "a"\n[[hook]]\non = ["Turn End"]\ncmd = "x"', /\[\[hook\]\] 1\.on: "Turn End" is not an event name/],
    ['[plugin]\nname = "a"\n[[hook]]\non = []\ncmd = "x"', /\[\[hook\]\] 1\.on: names no event/],
    ['[plugin]\nname = "a"\n[[hook]]\non = ["x"]\ncmd = "x"\nwhen = 1', /\[\[hook\]\] 1\.when: is not a setting/],
  ]
  for (const [text, message] of cases) {
    assert.throws(() => plugin(text), (err: unknown) => err instanceof PluginError && message.test(err.message), text)
  }
})
