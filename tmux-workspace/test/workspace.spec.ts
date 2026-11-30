import assert from 'node:assert/strict'
import { test } from 'node:test'

import { parseConfig } from '../src/config.ts'
import { shellQuote } from '../src/kit.ts'
import { isSupported, tmuxQuote } from '../src/tmux.ts'
import { projectKey } from '../src/workspace/layout.ts'
import { bindings, borderFormat, keysText, lookOptions, resizeHook } from '../src/workspace/look.ts'
import { expand } from '../src/workspace/panes.ts'
import { floatBox, homeBox, nextAnchor, resizeTo, shareOut } from '../src/workspace/place.ts'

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

test('a floating pane goes back to its anchor at its block\'s size, or the one + and - left it', () => {
  const block = parseConfig('[[block]]\nname = "pop"\ncmd = "x"\nplace = "float"\nanchor = "bottom-right"\nwidth = 40\nheight = 10\nmargin_y = 3').blocks[0]
  assert.ok(block !== undefined)
  assert.deepEqual(homeBox(block, 'bottom-right', '', 120, 40), { x: 79, y: 27, w: 40, h: 10 })
  assert.deepEqual(homeBox(block, 'bottom-right', '48x13', 120, 40), { x: 71, y: 24, w: 48, h: 13 })
  // A window smaller than the box: as big as the window, at its corner.
  assert.deepEqual(homeBox(block, 'bottom-right', '48x13', 40, 12), { x: 0, y: 0, w: 40, h: 12 })
  assert.deepEqual(homeBox(block, 'top-left', 'nonsense', 120, 40), { x: 1, y: 3, w: 40, h: 10 })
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

const CONFIG = parseConfig(
  '[[block]]\nname = "git-map"\ncmd = "x"\nkey = "g"\n[[block]]\nname = "notes"\ntitle = "my notes"\ncmd = "y"\n' +
    '[[layout]]\nname = "focus"\nblocks = []\n[[layout]]\nname = "code"\nblocks = ["git-map"]',
)


test('the titles carry buttons when the mouse is on, none on the agent\'s pane', () => {
  const format = borderFormat(true)
  // The title is a handle: dragging it moves a floating pane, the edges still resize.
  assert.match(format, /^#\[range=control\|5\] #\{pane_title\} #\[norange\]/)
  assert.match(format, /#\[range=control\|7\]\[#\{\?pane_floating_flag,dock,float\}\]/)
  assert.match(format, /#\[range=control\|6\]\[≡\]/)
  assert.match(format, /#\{\?#\{@ws-main\},,/)
  assert.equal(borderFormat(false), ' #{pane_title} #[align=right]#{?#{&&:#{@ws-main},#{@ws-badge}},#{@ws-badge} ,}')
  // The agent's pane shows what a plugin put in @ws-badge, at the right, before its menu.
  assert.ok(borderFormat(true).includes('#[align=right]#{?#{&&:#{@ws-main},#{@ws-badge}},#{@ws-badge} ,}'), borderFormat(true))
})

test('a size step grows a tiled pane along its strip, a floating one both ways, never past the window', () => {
  assert.deepEqual(resizeTo({ width: 40, height: 20, isFloating: false, strip: 'right' }, '+', 120, 40), { x: 45 })
  assert.deepEqual(resizeTo({ width: 40, height: 20, isFloating: false, strip: 'bottom' }, '-', 120, 40), { y: 18 })
  assert.deepEqual(resizeTo({ width: 40, height: 10, isFloating: true, strip: '' }, '+', 120, 40), { x: 48, y: 13 })
  assert.deepEqual(resizeTo({ width: 116, height: 36, isFloating: true, strip: '' }, '+', 120, 40), { x: 118, y: 38 })
  assert.deepEqual(resizeTo({ width: 12, height: 4, isFloating: true, strip: '' }, '-', 120, 40), { x: 10, y: 4 })
})

test("a strip is shared by the blocks' shares, normalised, every row kept", () => {
  assert.deepEqual(shareOut([20, 20], [60, 40]), [24, 16])
  assert.deepEqual(shareOut([20, 20], [30, 20]), [24, 16])
  assert.deepEqual(shareOut([13, 10, 10], [50, 50, 50]), [11, 11, 11])
  assert.deepEqual(shareOut([5, 6], [50, 50]), [6, 5])
})

test('a tmux string escapes what tmux would expand', () => {
  assert.equal(tmuxQuote('echo "$HOME" ~ \\'), '"echo \\"\\$HOME\\" \\~ \\\\"')
})

test('the look sets titles only when asked', () => {
  const on = lookOptions(parseConfig(''))
  assert.deepEqual(on.map(([k]) => k), ['pane-border-status', 'pane-border-format', 'pane-border-lines', 'pane-border-style', 'pane-active-border-style'])
  assert.deepEqual(lookOptions(parseConfig('[workspace]\ntitles = false')).map(([k]) => k), ['pane-border-lines', 'pane-border-style', 'pane-active-border-style'])
})


test('the workspace needs a tmux server of 3.8 or newer', () => {
  for (const v of ['3.8', '3.8a', '3.9', '4.0', 'next-3.9']) assert.equal(isSupported(v), true, v)
  for (const v of ['3.7c', '3.7', '3.6a', '2.9', 'master']) assert.equal(isSupported(v), false, v)
})

test('a project\'s layout is kept under a name made of its path', () => {
  assert.equal(projectKey('/home/a/my repo'), 'home~a~my_repo')
  assert.equal(projectKey('/srv/x.y-z'), 'srv~x.y-z')
})

test('with Alt on, the blocks, the layouts, the menu, floating and focus need no prefix', () => {
  const keys = bindings(CONFIG, 'ws')
    .filter(b => b.table === 'root' && b.key.startsWith('M-'))
    .map(b => [b.key, b.command.join(' ')])
  assert.deepEqual(
    keys.map(([k]) => k),
    ['M-G', 'M-1', 'M-2', 'M-W', 'M-X', 'M-`'],
  )
  assert.match(keys[0]?.[1] ?? '', /ws --quiet toggle git-map$/)
  assert.match(keys[2]?.[1] ?? '', /ws --quiet layout code$/)
  assert.equal(keys[5]?.[1], 'last-pane')
  const off = parseConfig('[workspace]\nalt = false\nmouse = false')
  assert.deepEqual(bindings(off, 'ws').map(b => b.key), ['W'])
})

test('a hook floats the strips in a narrow window and docks them back', () => {
  const hook = resizeHook('ws')
  assert.equal(hook[0], 'window-resized[73]')
  assert.match(hook[1] ?? '', /^run-shell -b "ws --quiet adapt --pane #\{pane_id\}"$/)
})

test('the key list names every key the config gives', () => {
  const text = keysText(CONFIG)
  for (const line of [/prefix W +the menu/, /g +git-map/, /1 +focus/, /2 +code/, /Alt\+Shift\+G +git-map/, /Alt\+` +the agent and the last block/]) {
    assert.match(text, line)
  }
})
