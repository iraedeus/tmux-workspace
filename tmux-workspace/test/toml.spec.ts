import assert from 'node:assert/strict'
import { test } from 'node:test'

import { parseToml, TomlError } from '../src/toml.ts'

test('reads tables, arrays of tables and the value kinds a config uses', () => {
  const doc = parseToml(`
# the look
[workspace]
key = "W"        # opens the menu
titles = true
ratio = 0.35

[[block]]
name = 'git-map'
size = "35%"
show = ["task", "git"]

[[block]]
name = "bg-log"
width = 48
show = [
  "task",   # several lines
]
`)
  assert.deepEqual(doc, {
    workspace: { key: 'W', titles: true, ratio: 0.35 },
    block: [
      { name: 'git-map', size: '35%', show: ['task', 'git'] },
      { name: 'bg-log', width: 48, show: ['task'] },
    ],
  })
})

test('reads escapes in basic strings, none in literal ones', () => {
  assert.deepEqual(parseToml('a = "x\\"y\\\\z\\n\\u00e9"\nb = \'c:\\path\''), { a: 'x"y\\z\né', b: 'c:\\path' })
})

test('reads dotted keys and underscores in numbers', () => {
  assert.deepEqual(parseToml('a.b = 1_000\n[c.d]\ne = -2'), { a: { b: 1000 }, c: { d: { e: -2 } } })
})

test('names the line of what it cannot read', () => {
  const cases: [string, RegExp][] = [
    ['a = right', /line 1: "right" is not a value/],
    ['\n\na = "open', /line 3: a string is not closed/],
    ['a = 1\na = 2', /line 2: "a" is set twice/],
    ['a = 1 2', /line 1: unexpected "2"/],
    ['[[b]\nx = 1', /line 1: an array of tables ends with "]]"/],
    ['a = [1 2]', /line 1: expected "," or "\]"/],
    ['= 1', /line 1: expected a key/],
  ]
  for (const [text, message] of cases) {
    assert.throws(() => parseToml(text), (err: unknown) => err instanceof TomlError && message.test(err.message))
  }
})

test('what the README says the config does not read is an error with its line', () => {
  const cases: [string, RegExp][] = [
    ['\na = {b = 1}', /line 2: expected a value, found "\{"/],
    ['a = """\nx\n"""', /line 1: unexpected/],
    ['a = 2026-11-28', /line 1: "2026-11-28" is not a value \(strings take quotes\)/],
  ]
  for (const [text, message] of cases) {
    assert.throws(() => parseToml(text), (err: unknown) => err instanceof TomlError && message.test(err.message))
  }
})
