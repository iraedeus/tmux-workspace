import assert from 'node:assert/strict'
import { test } from 'node:test'

import { parseArgs } from '../src/cli.ts'
import { parseConfig } from '../src/config.ts'
import { expand, floatBox, isSupported, lookOptions, menuArgs, nextAnchor, shellQuote, tmuxQuote } from '../src/workspace.ts'

const box = (anchor: 'top-right' | 'bottom-right' | 'bottom-left' | 'top-left' | 'centre') =>
  floatBox(
    { width: { value: 40, isPercent: false }, height: { value: 10, isPercent: false }, anchor, marginX: 1, marginY: 3 },
    120,
    40,
  )

test('a floating box sits at its anchor, margins kept', () => {
  assert.deepEqual(box('top-right'), { x: 79, y: 3, w: 40, h: 10 })
  assert.deepEqual(box('bottom-right'), { x: 79, y: 27, w: 40, h: 10 })
  assert.deepEqual(box('bottom-left'), { x: 1, y: 27, w: 40, h: 10 })
  assert.deepEqual(box('top-left'), { x: 1, y: 3, w: 40, h: 10 })
  assert.deepEqual(box('centre'), { x: 40, y: 15, w: 40, h: 10 })
})

test('a box in percent follows the window and never outgrows it', () => {
  const b = floatBox({ width: { value: 50, isPercent: true }, height: { value: 200, isPercent: false }, anchor: 'top-left', marginX: 0, marginY: 0 }, 80, 24)
  assert.deepEqual(b, { x: 0, y: 0, w: 40, h: 24 })
})

test('m walks the corners, then the centre, then starts again', () => {
  assert.deepEqual(
    ['top-right', 'bottom-right', 'bottom-left', 'top-left', 'centre'].map(nextAnchor),
    ['bottom-right', 'bottom-left', 'top-left', 'centre', 'top-right'],
  )
  assert.equal(nextAnchor('nowhere'), 'top-right')
})

test('values handed to a block command are quoted for the shell', () => {
  assert.equal(expand('bglog --state {state} --pane {main}', { state: "/tmp/my tasks's.json", main: '%3' }), "bglog --state '/tmp/my tasks'\\''s.json' --pane %3")
  assert.equal(expand('x {missing}', {}), "x ''")
  assert.equal(shellQuote('/home/a/b-c_d.json'), '/home/a/b-c_d.json')
})

test('the menu lists the blocks by key, then float, move, save and restore', () => {
  const config = parseConfig('[[block]]\nname = "git-map"\ncmd = "x"\nkey = "g"\n[[block]]\nname = "notes"\ntitle = "my notes"\ncmd = "y"')
  const args = menuArgs(config, '/opt/tmux workspace/cli')
  assert.deepEqual(args.slice(0, 10), ['display-menu', '-b', 'rounded', '-T', ' workspace ', '-x', 'C', '-y', 'C', 'git-map'])
  const items = args.slice(9)
  assert.deepEqual(
    [items[0], items[1], items[3], items[4], items[6], items[7], items[8], items[9], items[10]],
    ['git-map', 'g', 'my notes', '', '', 'float / dock', 'x', `run-shell -b ${tmuxQuote("'/opt/tmux workspace/cli' --quiet toggle-float --pane #{pane_id}")}`, 'move'],
  )
  // Quiet: tmux would show the output of run-shell in the pane, so the menu's commands answer on the status line.
  assert.equal(items[2], `run-shell -b "'/opt/tmux workspace/cli' --quiet toggle git-map"`)
})

test('a tmux string escapes what tmux would expand', () => {
  assert.equal(tmuxQuote('echo "$HOME" ~ \\'), '"echo \\"\\$HOME\\" \\~ \\\\"')
})

test('the look sets titles only when asked', () => {
  const on = lookOptions(parseConfig(''))
  assert.deepEqual(on.map(([k]) => k), ['pane-border-status', 'pane-border-format', 'pane-border-lines', 'pane-border-style', 'pane-active-border-style'])
  assert.deepEqual(lookOptions(parseConfig('[workspace]\ntitles = false')).map(([k]) => k), ['pane-border-lines', 'pane-border-style', 'pane-active-border-style'])
})

test('reads the options and the values to hand over', () => {
  assert.deepEqual(parseArgs(['event', 'task', '--main', '%1', '--set', 'state=/a=b', '--pane', '%2']), {
    command: 'event',
    rest: ['task'],
    main: '%1',
    pane: '%2',
    vars: { state: '/a=b' },
    quiet: false,
  })
  assert.throws(() => parseArgs(['show', '--set', 'novalue']), /--set takes name=value/)
  assert.throws(() => parseArgs(['show', '--bogus']), /unknown option --bogus/)
  assert.equal(parseArgs(['--quiet', 'toggle', 'a']).quiet, true)
  assert.equal(parseArgs(['toggle', 'a']).quiet, false)
})

test('the workspace needs a tmux server of 3.8 or newer', () => {
  for (const v of ['3.8', '3.8a', '3.9', '4.0', 'next-3.9']) assert.equal(isSupported(v), true, v)
  for (const v of ['3.7c', '3.7', '3.6a', '2.9', 'master']) assert.equal(isSupported(v), false, v)
})
