import assert from 'node:assert/strict'
import { test } from 'node:test'

import { agentName, exitCode, runAgent } from '../src/agentRun.ts'
import { parseArgs } from '../src/args.ts'

test('the agent is named after its command', () => {
  assert.equal(agentName('codex'), 'codex')
  assert.equal(agentName('/usr/local/bin/gemini'), 'gemini')
  assert.equal(agentName('Aider.py'), 'aider-py')
  assert.equal(agentName('./9'), 'agent')
})

test('the exit code is the agent\'s, or 128 + the signal that ended it', () => {
  assert.equal(exitCode(3, null), 3)
  assert.equal(exitCode(null, 'SIGTERM'), 143)
  assert.equal(exitCode(null, 'SIGINT'), 130)
})

test('run without a command after -- says how', async () => {
  await assert.rejects(runAgent(parseArgs(['run', '--agent', 'x']), () => '', { TMUX: '/tmp/s,1,0', TMUX_PANE: '%1' }), /run needs the agent's command after --/)
})
