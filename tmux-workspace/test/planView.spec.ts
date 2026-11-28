import assert from 'node:assert/strict'
import { test } from 'node:test'

import { PLAN_VERSION, parsePlan, renderPlan } from '../src/planView.ts'

const plain = (lines: string[]) => lines.map(l => l.replace(/\x1b\[[0-9;]*m/g, ''))

const items = [
  { id: '1', subject: 'Read the config', status: 'completed' as const },
  { id: '2', subject: 'Write the parser', status: 'in_progress' as const, activeForm: 'Writing the parser' },
  { id: '3', subject: 'Test it', status: 'pending' as const },
]

test('the plan: a count, then each task by its state, the one in progress in its present tense', () => {
  assert.deepEqual(plain(renderPlan(items, 40, 10)), [' 1/3 done', ' ✓ Read the config', ' ● Writing the parser', ' ○ Test it'])
  assert.match(renderPlan(items, 40, 10)[1] ?? '', /\x1b\[32m✓/)
  assert.match(renderPlan(items, 40, 10)[2] ?? '', /\x1b\[33m●/)
})

test('a long plan scrolls to keep the task in progress in view; long subjects are cut', () => {
  const many = Array.from({ length: 10 }, (_, i) => ({ id: String(i), subject: `task ${i}`, status: (i < 6 ? 'completed' : 'pending') as 'completed' | 'pending' }))
  assert.deepEqual(plain(renderPlan(many, 40, 4)), [' 6/10 done', ' ✓ task 5', ' ○ task 6', ' ○ task 7'])
  assert.deepEqual(plain(renderPlan([{ id: '1', subject: 'a very long subject indeed', status: 'pending' }], 12, 3)), [' 0/1 done', ' ○ a very …'])
})

test('no plan says so', () => {
  assert.deepEqual(plain(renderPlan([], 60, 5)), [' No plan yet: it shows when the agent makes one.'])
})

test('the plan file: version 1, or none from before versions; items that make no sense are left out', () => {
  assert.equal(PLAN_VERSION, 1)
  const file = { version: 1, items: [...items, { id: '4', subject: '', status: 'pending' }, { id: '5', subject: 'odd', status: 'maybe' }, 'junk'] }
  assert.deepEqual(parsePlan(JSON.stringify(file)), { items })
  assert.deepEqual(parsePlan(JSON.stringify({ items })), { items })
  assert.deepEqual(parsePlan('not json'), { items: [] })
  assert.deepEqual(parsePlan('{}'), { items: [] })
})

test('a plan file newer than the block says so, and the block shows that instead', () => {
  assert.deepEqual(parsePlan(JSON.stringify({ version: 2, items })), { items: [], newer: 2 })
  assert.deepEqual(plain(renderPlan([], 60, 5, 2)), [' The plan file is version 2: update tmux-workspace.'])
})
