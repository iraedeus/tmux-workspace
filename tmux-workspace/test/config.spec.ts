import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { canonicalEvent, ConfigError, isEventName, parseConfig, userConfigPath } from '../src/config.ts'
import { loadConfig } from '../src/load.ts'
import { addPlugin, registryPath } from '../src/registry.ts'

test('fills what a block leaves out', () => {
  const { look, blocks, layouts } = parseConfig('[[block]]\nname = "git-map"\ncmd = "gitmap"')
  assert.deepEqual(look, {
    key: 'W',
    titles: true,
    mouse: true,
    alt: true,
    remember: true,
    narrow: 110,
    border: 'single',
    active: 'green',
    inactive: 'brightblack',
    menuBorder: 'rounded',
  })
  assert.deepEqual(layouts, [])
  assert.deepEqual(blocks, [
    {
      name: 'git-map',
      cmd: 'gitmap',
      title: 'git-map',
      place: 'right',
      size: { value: 35, isPercent: true },
      share: { value: 50, isPercent: true },
      width: { value: 50, isPercent: true },
      height: { value: 40, isPercent: true },
      anchor: 'top-right',
      marginX: 1,
      marginY: 1,
      show: [],
      order: 100,
    },
  ])
})

test('a block may look different floating, share its strip, and show elsewhere on an event', () => {
  const { blocks } = parseConfig('[[block]]\nname = "a"\ncmd = "full"\nfloat_cmd = "mini"\nshare = "60%"\nevent_place = "float"')
  assert.equal(blocks[0]?.floatCmd, 'mini')
  assert.equal(blocks[0]?.eventPlace, 'float')
  assert.deepEqual(blocks[0]?.share, { value: 60, isPercent: true })
})

test('layouts name the blocks they show, in order, and get the keys 1 to 9', () => {
  const { layouts } = parseConfig(
    '[[block]]\nname = "a"\ncmd = "x"\n[[block]]\nname = "b"\ncmd = "y"\n' +
      '[[layout]]\nname = "focus"\nblocks = []\n[[layout]]\nname = "both"\nblocks = ["b", "a"]',
  )
  assert.deepEqual(layouts, [
    { name: 'focus', key: '1', blocks: [] },
    { name: 'both', key: '2', blocks: ['b', 'a'] },
  ])
})

test('a start layout must be one of the config\'s', () => {
  const { look } = parseConfig('[workspace]\nstart_layout = "focus"\nnarrow = 0\n[[layout]]\nname = "focus"\nblocks = []')
  assert.equal(look.startLayout, 'focus')
  assert.equal(look.narrow, 0)
})

test('reads sizes in cells or percent', () => {
  const { blocks } = parseConfig('[[block]]\nname = "a"\ncmd = "x"\nplace = "float"\nwidth = 48\nheight = "30%"')
  assert.deepEqual(blocks[0]?.width, { value: 48, isPercent: false })
  assert.deepEqual(blocks[0]?.height, { value: 30, isPercent: true })
})

test('events: the known ones also by their old names, and any name an adapter sends', () => {
  const { blocks } = parseConfig('[[block]]\nname = "a"\ncmd = "x"\nshow = ["task", "git", "plan", "build.failed", "turn.end"]')
  assert.deepEqual(blocks[0]?.show, ['task.start', 'git.change', 'plan.new', 'build.failed', 'turn.end'])
  assert.equal(canonicalEvent('git'), 'git.change')
  assert.equal(canonicalEvent('git.change'), 'git.change')
  assert.equal(canonicalEvent('agent.waiting'), 'agent.waiting')
  assert.equal(isEventName('my-plugin.ready'), true)
  assert.equal(isEventName('Ready'), false)
  assert.equal(isEventName('a..b'), false)
})

test('a typo is an error naming the key, not a block that does nothing', () => {
  const cases: [string, RegExp][] = [
    ['[[block]]\nname = "a"\ncmd = "x"\nplcae = "float"', /\[\[block\]\] "a"\.plcae: is not a setting/],
    ['[[block]]\nname = "a"\ncmd = "x"\nplace = "floating"', /\.place: must be one of right, left/],
    ['[[block]]\nname = "a"', /\.cmd: is missing/],
    ['[[block]]\nname = "a"\ncmd = "x"\nkey = "x"', /\.key: is the menu's own/],
    ['[[block]]\nname = "a"\ncmd = "x"\nkey = "g"\n[[block]]\nname = "b"\ncmd = "y"\nkey = "g"', /"b"\.key: is taken/],
    ['[[block]]\nname = "a"\ncmd = "x"\n[[block]]\nname = "a"\ncmd = "y"', /\.name: is used by two blocks/],
    ['[[block]]\nname = "a"\ncmd = "x"\nsize = "150%"', /\.size: must be a number of cells/],
    ['[[block]]\nname = "a"\ncmd = "x"\nshow = ["Commit!"]', /\.show: "Commit!" is not an event name: lowercase words joined by dots/],
    ['[[block]]\nname = "a"\ncmd = "x"\nshow = [1]', /\.show: lists events, as strings/],
    ['[workspace]\nborder = "rounded"', /\[workspace\]\.border: must be one of single, double, heavy, simple/],
    ['[workspace]\nkey = "Ww"', /\[workspace\]\.key: must be one key/],
    ['[look]\nkey = "W"', /config\.look: is not a setting/],
    ['[[block]]\nname = "a"\ncmd = "x"\nkey = "1"', /\.key: must be one lowercase letter \(digits are the layouts'\)/],
    ['[[layout]]\nname = "l"\nblocks = []\n[[layout]]\nname = "l"\nblocks = []', /\[\[layout\]\] "l"\.name: is used by two layouts/],
    ['[[layout]]\nname = "l"', /\[\[layout\]\] "l"\.blocks: is missing/],
    ['[workspace]\nmouse = "yes"', /\[workspace\]\.mouse: must be true or false/],
    ['[workspace]\nalt = 1', /\[workspace\]\.alt: must be true or false/],
    ['[workspace]\nnarrow = -5', /\[workspace\]\.narrow: must be a whole number/],
    ['[workspace]\nstart_layout = "nowhere"', /\[workspace\]\.start_layout: names no layout "nowhere"/],
    ['[[block]]\nname = "a"\ncmd = "x"\nevent_place = "popup"', /\.event_place: must be one of right, left/],
  ]
  for (const [text, message] of cases) {
    assert.throws(() => parseConfig(text), (err: unknown) => err instanceof ConfigError && message.test(err.message), text)
  }
})

test('the default config brings no block and names none; plugins added bring theirs', () => {
  const state = mkdtempSync(join(tmpdir(), 'ws-default-'))
  const env = { TMUX_WORKSPACE_CONFIG: '/nowhere/config.toml', XDG_STATE_HOME: state }
  try {
    const bare = loadConfig(env)
    assert.deepEqual(bare.config.blocks, [])
    assert.deepEqual(bare.config.layouts, [{ name: 'focus', key: '1', blocks: [] }])
    assert.deepEqual(bare.warnings, [])

    // Two plugins as plugins are written: a block each, its program in the plugin's folder.
    const plugin = (name: string, toml: string) => {
      const root = join(state, name)
      mkdirSync(join(root, 'blocks'), { recursive: true })
      writeFileSync(join(root, 'blocks', name), '#!/bin/sh\n', { mode: 0o755 })
      writeFileSync(join(root, 'workspace.toml'), `[plugin]\nname = "${name}"\n\n[[block]]\nname = "${name}"\ncmd = "{root}/blocks/${name} --cwd {cwd}"\nfloat_cmd = "{root}/blocks/${name} --mini"\n${toml}`)
      return root
    }
    addPlugin(registryPath(env), plugin('git-map', 'key = "g"\norder = 10\n'))
    addPlugin(registryPath(env), plugin('agents-map', 'key = "a"\nplace = "left"\norder = 40\n'))
    const { config, warnings } = loadConfig(env)
    assert.deepEqual(warnings, [])
    assert.deepEqual(
      config.blocks.map(b => [b.name, b.place, b.key, b.floatCmd !== undefined, b.plugin]),
      [
        ['git-map', 'right', 'g', true, 'git-map'],
        ['agents-map', 'left', 'a', true, 'agents-map'],
      ],
    )
    for (const b of config.blocks) {
      const script = /^\{root\}\/(\S+)/.exec(b.cmd)?.[1] ?? ''
      assert.ok(script !== '' && existsSync(join(b.root ?? '', script)), `${b.name}: ${b.cmd} runs a script of its plugin`)
    }
  } finally {
    rmSync(state, { recursive: true, force: true })
  }
})

test('the config lives where XDG says, unless told otherwise', () => {
  assert.equal(userConfigPath({ XDG_CONFIG_HOME: '/x' }), '/x/tmux-workspace/config.toml')
  assert.equal(userConfigPath({ TMUX_WORKSPACE_CONFIG: '/y.toml', XDG_CONFIG_HOME: '/x' }), '/y.toml')
})
