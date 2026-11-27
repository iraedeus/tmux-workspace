import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { ConfigError, DEFAULT_CONFIG, parseConfig, userConfigPath } from '../src/config.ts'

test('fills what a block leaves out', () => {
  const { look, blocks } = parseConfig('[[block]]\nname = "git-map"\ncmd = "gitmap"')
  assert.deepEqual(look, {
    key: 'W',
    titles: true,
    border: 'single',
    active: 'green',
    inactive: 'brightblack',
    menuBorder: 'rounded',
  })
  assert.deepEqual(blocks, [
    {
      name: 'git-map',
      cmd: 'gitmap',
      title: 'git-map',
      place: 'right',
      size: { value: 35, isPercent: true },
      width: { value: 50, isPercent: true },
      height: { value: 40, isPercent: true },
      anchor: 'top-right',
      marginX: 1,
      marginY: 1,
      show: [],
    },
  ])
})

test('reads sizes in cells or percent', () => {
  const { blocks } = parseConfig('[[block]]\nname = "a"\ncmd = "x"\nplace = "float"\nwidth = 48\nheight = "30%"')
  assert.deepEqual(blocks[0]?.width, { value: 48, isPercent: false })
  assert.deepEqual(blocks[0]?.height, { value: 30, isPercent: true })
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
    ['[[block]]\nname = "a"\ncmd = "x"\nshow = ["commit"]', /\.show: lists events, of task, git/],
    ['[workspace]\nborder = "rounded"', /\[workspace\]\.border: must be one of single, double, heavy, simple/],
    ['[workspace]\nkey = "Ww"', /\[workspace\]\.key: must be one key/],
    ['[look]\nkey = "W"', /config\.look: is not a setting/],
  ]
  for (const [text, message] of cases) {
    assert.throws(() => parseConfig(text), (err: unknown) => err instanceof ConfigError && message.test(err.message), text)
  }
})

test('the default config reads', () => {
  const { blocks } = parseConfig(readFileSync(DEFAULT_CONFIG, 'utf8'))
  assert.deepEqual(
    blocks.map(b => [b.name, b.place, b.key]),
    [
      ['git-map', 'right', 'g'],
      ['bg-log', 'float', 'b'],
    ],
  )
})

test('the config lives where XDG says, unless told otherwise', () => {
  assert.equal(userConfigPath({ XDG_CONFIG_HOME: '/x' }), '/x/tmux-workspace/config.toml')
  assert.equal(userConfigPath({ TMUX_WORKSPACE_CONFIG: '/y.toml', XDG_CONFIG_HOME: '/x' }), '/y.toml')
})
