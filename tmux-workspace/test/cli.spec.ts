// The command line: the options each command takes, and the agent's command after --.

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { parseArgs } from '../src/args.ts'
import { COMMAND_NAMES, run } from '../src/cli.ts'

test('reads the options and the values to hand over', () => {
  assert.deepEqual(parseArgs(['event', 'task', '--main', '%1', '--set', 'state=/a=b', '--pane', '%2']), {
    command: 'event',
    rest: ['task'],
    main: '%1',
    pane: '%2',
    vars: { state: '/a=b' },
    quiet: false,
    wait: false,
    noGit: false,
    at: 'centre',
    since: 'now',
    path: false,
    yes: false,
    undo: false,
    done: false,
  })
  assert.equal(parseArgs(['spawn', 'x', '--done']).done, true)
  assert.equal(parseArgs(['setup', '--yes']).yes, true)
  assert.equal(parseArgs(['setup', '--undo']).undo, true)
  assert.equal(parseArgs(['watch', '--since', 'start']).since, 'start')
  assert.equal(parseArgs(['watch', '--path']).path, true)
  assert.equal(parseArgs(['watch']).path, false)
  assert.throws(() => parseArgs(['watch', '--since', 'yesterday']), /--since takes now or start/)
  assert.throws(() => parseArgs(['show', '--set', 'novalue']), /--set takes name=value/)
  assert.throws(() => parseArgs(['show', '--bogus']), /unknown option --bogus/)
  assert.equal(parseArgs(['--quiet', 'toggle', 'a']).quiet, true)
  assert.equal(parseArgs(['toggle', 'a']).quiet, false)
})

test('run takes the agent\'s command after --, its options before', () => {
  const parsed = parseArgs(['run', '--agent', 'codex', '--no-git', '--', 'codex', '--model', 'o4', '--', 'x'])
  assert.equal(parsed.command, 'run')
  assert.equal(parsed.agent, 'codex')
  assert.equal(parsed.noGit, true)
  assert.deepEqual(parsed.agentCommand, ['codex', '--model', 'o4', '--', 'x'])
  assert.deepEqual(parsed.rest, [])
  assert.equal(parseArgs(['attach', '--agent', 'claude-code']).agent, 'claude-code')
  assert.throws(() => parseArgs(['attach', '--agent', 'Claude Code']), /--agent takes a name of lowercase letters, digits and -/)
})

test('the help lists every command of the table, and the table has every command the help lists', () => {
  const listed = new Set(run(['help'], () => '').split('\n').flatMap(l => /^ {2}([a-z][a-z-]*)\b/.exec(l)?.[1] ?? []))
  assert.deepEqual([...listed].sort(), COMMAND_NAMES.filter(n => n !== 'help').sort())
})

test('a command that lasts is not started by run: it says how to start it', () => {
  assert.throws(() => run(['watch'], () => ''), /watch is started from the command line: tmux-workspace watch \[--main %N\]/)
  assert.throws(() => run(['run', '--', 'true'], () => ''), /run is started from the command line: tmux-workspace run -- <command>/)
  assert.throws(() => run(['nosuch'], () => ''), /unknown command "nosuch"\n\nusage:/)
})
