import { expect, test } from 'claude-code/testing'

import { clock, displayLines, exitCodeOf, fitAnsi, labelOf, outputPathIn, parseTasks, stateOf, TASKS_VERSION, terminalColor, widthOf } from '../hooks/tail'

const TASK = { id: 'b1', path: '/tmp/b1.output', command: 'pytest -q', startedAt: 0 }

test('reads the exit line Claude Code appends', async () => {
  expect(exitCodeOf('tick 1\ntick 2\n\n[exited with code 3]\n')).toBe(3)
  expect(exitCodeOf('[exited with code 0]')).toBe(0)
  expect(exitCodeOf('still running\n')).toBeNull()
  expect(stateOf(TASK, 'ok\n[exited with code 0]\n')).toEqual({ kind: 'done', code: 0 })
  expect(stateOf(TASK, 'half')).toEqual({ kind: 'running' })
  expect(stateOf({ ...TASK, stoppedAt: 5 }, 'half')).toEqual({ kind: 'killed' })
  expect(stateOf(TASK, null)).toEqual({ kind: 'missing' })
})

test('an exit code in the record wins: a harness that appends no exit line writes it there', async () => {
  expect(stateOf({ ...TASK, exitCode: 2, endedAt: 9 }, 'half')).toEqual({ kind: 'done', code: 2 })
  expect(stateOf({ ...TASK, exitCode: 0 }, null)).toEqual({ kind: 'done', code: 0 })
})

test('the tasks file: version 1, or none from before versions; a newer one is not guessed at', async () => {
  expect(TASKS_VERSION).toBe(1)
  const tasks = [TASK, { id: 'b2', path: '/tmp/b2.output', command: 'make', startedAt: 3, exitCode: 1, endedAt: 7 }]
  expect(parseTasks(JSON.stringify({ version: 1, tasks: [...tasks, { id: 'no path' }, 7] }))).toEqual({ tasks })
  expect(parseTasks(JSON.stringify({ tasks }))).toEqual({ tasks })
  expect(parseTasks('nope')).toEqual({ tasks: [] })
  expect(parseTasks(JSON.stringify({ version: 2, tasks }))).toEqual({ tasks: [], newer: 2 })
})

test('shows output as a terminal leaves it', async () => {
  const text = 'start\n 10%\r 50%\r100%\r\n\x1b[32mpassed\x1b[0m\tin 1s\x1b]0;title\x07\n\x1b[2Kdone\n\n[exited with code 0]\n'
  expect(displayLines(text, true)).toEqual(['start', '100%', 'passed    in 1s', 'done'])
  expect(displayLines(text, false)[2]).toBe('\x1b[32mpassed\x1b[0m    in 1s')
})

test('cuts colored lines by what they show', async () => {
  const line = '\x1b[31mred\x1b[0m and more'
  expect(widthOf(line)).toBe(12)
  expect(fitAnsi(line, 20)).toBe(line)
  expect(fitAnsi(line, 6)).toBe('\x1b[31mred\x1b[0m a…')
  expect(widthOf(fitAnsi(line, 6))).toBe(6)
})

test('names tasks and times them', async () => {
  expect(labelOf({ ...TASK, description: 'Run the tests' }, 40)).toBe('Run the tests')
  expect(labelOf(TASK, 6)).toBe('pytes…')
  expect(clock(42_000)).toBe('0:42')
  expect(clock(3_723_000)).toBe('1:02:03')
})

test('finds the output path in the result text', async () => {
  const text =
    'Command running in background with ID: b9. Output is being written to: /tmp/claude-1000/p/s/tasks/b9.output. You will be notified'
  expect(outputPathIn(text)).toBe('/tmp/claude-1000/p/s/tasks/b9.output')
  expect(outputPathIn('nothing here')).toBeNull()
})

test('in Claude Code the marks take the terminal\'s colours', async () => {
  expect(terminalColor('warning')).toBe('yellow')
  expect(terminalColor('success')).toBe('green')
  expect(terminalColor('error')).toBe('red')
  expect(terminalColor('inactive')).toBe('gray')
  expect(terminalColor('blue')).toBe('blue')
})
