import { expect, test } from 'claude-code/testing'

import { applyCall, isFresh } from '../hooks/plan'
import type { PlanItem } from '../hooks/plan'

const todos = [
  { content: 'Read the config', status: 'completed', activeForm: 'Reading the config' },
  { content: 'Write the parser', status: 'in_progress', activeForm: 'Writing the parser' },
  { content: 'Test it', status: 'pending', activeForm: 'Testing it' },
]

test('TodoWrite gives the whole list', async () => {
  expect(applyCall([], 'TodoWrite', { todos }, {})).toEqual([
    { id: '1', subject: 'Read the config', status: 'completed', activeForm: 'Reading the config' },
    { id: '2', subject: 'Write the parser', status: 'in_progress', activeForm: 'Writing the parser' },
    { id: '3', subject: 'Test it', status: 'pending', activeForm: 'Testing it' },
  ])
})

test('TaskCreate adds a task under the id Claude Code gave it, TaskUpdate changes or deletes it', async () => {
  let plan: PlanItem[] = []
  plan = applyCall(plan, 'TaskCreate', { subject: 'Write the parser', activeForm: 'Writing the parser' }, { task: { id: '7', subject: 'Write the parser' } }) ?? plan
  plan = applyCall(plan, 'TaskCreate', { subject: 'Test it' }, { task: { id: '8', subject: 'Test it' } }) ?? plan
  expect(plan.map(i => [i.id, i.status])).toEqual([
    ['7', 'pending'],
    ['8', 'pending'],
  ])
  plan = applyCall(plan, 'TaskUpdate', { taskId: '7', status: 'in_progress' }, { success: true, taskId: '7', updatedFields: ['status'] }) ?? plan
  expect(plan[0]?.status).toBe('in_progress')
  plan = applyCall(plan, 'TaskUpdate', { taskId: '8', status: 'deleted' }, { success: true, taskId: '8', updatedFields: ['status'] }) ?? plan
  expect(plan.map(i => i.id)).toEqual(['7'])
  // A failed update changes nothing.
  expect(applyCall(plan, 'TaskUpdate', { taskId: '7', status: 'completed' }, { success: false, taskId: '7', updatedFields: [] })).toBeNull()
})

test("TaskList brings the list in line with Claude Code's", async () => {
  const plan: PlanItem[] = [{ id: '7', subject: 'Write the parser', status: 'in_progress', activeForm: 'Writing the parser' }]
  const tasks = [
    { id: '7', subject: 'Write the parser', status: 'completed', blockedBy: [] },
    { id: '9', subject: 'Ship it', status: 'pending', blockedBy: [] },
  ]
  expect(applyCall(plan, 'TaskList', {}, { tasks })).toEqual([
    { id: '7', subject: 'Write the parser', status: 'completed', activeForm: 'Writing the parser' },
    { id: '9', subject: 'Ship it', status: 'pending' },
  ])
})

test('other tools and odd shapes are no plan change', async () => {
  expect(applyCall([], 'Bash', { command: 'ls' }, {})).toBeNull()
  expect(applyCall([], 'TodoWrite', { todos: 'nope' }, {})).toBeNull()
  expect(applyCall([], 'TaskCreate', { subject: 'x' }, { nothing: true })).toBeNull()
})

test('a plan is new when nothing was left to do before and something is now', async () => {
  const open = [{ id: '1', subject: 'a', status: 'pending' as const }]
  const done = [{ id: '1', subject: 'a', status: 'completed' as const }]
  expect(isFresh([], open)).toBe(true)
  expect(isFresh(done, open)).toBe(true)
  expect(isFresh(open, [...open, { id: '2', subject: 'b', status: 'pending' as const }])).toBe(false)
  expect(isFresh([], [])).toBe(false)
})
