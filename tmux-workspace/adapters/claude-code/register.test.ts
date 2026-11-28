import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

type Hook = Parameters<TestBody>[1]

// The test environment has timers; the mod's types (no DOM, no Node) do not name them.
declare const setTimeout: (fn: (value?: unknown) => void, ms: number) => unknown

/** Stands for the engine: inside tmux in pane %7 unless `pane` is ''; records what runs. */
function engine(on: Hook, pane = '%7', answer = { exitCode: 0, stdout: '', stderr: '' }) {
  const runs: string[][] = []
  const toasts: string[] = []
  const files: Record<string, string> = {}
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_DATA: '/data' } }))
  on('session.id', () => ({ value: 's1' }))
  on('classic.PostToolUse', () => ({}))
  on('fs.write', (_, e) => {
    files[e.path] = e.text
    return { value: undefined }
  })
  on('command.register', () => ({ value: { command: 'ws' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  on('ui.toast', (_, e) => {
    toasts.push(String(e.text))
    return { value: undefined }
  })
  on('process.run', (_, e) => {
    runs.push([...e.argv])
    const isPaneQuery = e.argv[0] === 'sh' && e.argv[1] === '-c'
    const res = isPaneQuery ? { exitCode: 0, stdout: pane, stderr: '' } : answer
    return { value: { ...res, isStdoutTruncated: false, isStderrTruncated: false } }
  })
  return { runs, toasts, files }
}

const cli = (runs: string[][]) => runs.filter(r => r[1]?.endsWith('/cli/tmux-workspace')).map(r => r.slice(2))

const ws = (args: string) => ({
  command: 'ws',
  args,
  origin: { kind: 'composer' as const },
  presentation: { isFullscreen: false, columns: 160 },
})

test('a session in tmux marks its pane and binds; its end hides the blocks', async ($, on) => {
  const { runs } = engine(on)
  await $.session.start({ cwd: '/w', surface: 'terminal', isInteractive: true })
  await new Promise(resolve => setTimeout(resolve, 50))
  expect(cli(runs)).toEqual([['attach', '--main', '%7', '--agent', 'claude-code']])
  await $.session.end({ reason: 'other', sessionId: 's1', resume: { id: 's1' } })
  expect(cli(runs)).toEqual([
    ['attach', '--main', '%7', '--agent', 'claude-code'],
    ['detach', '--main', '%7'],
  ])
})

test('/ws opens the menu, /ws <block> toggles it, layouts, save and restore pass through', async ($, on) => {
  const { runs } = engine(on)
  await $.command.run(ws(''))
  await $.command.run(ws('git-map'))
  await $.command.run(ws('save focus'))
  await $.command.run(ws('layout side'))
  expect(cli(runs)).toEqual([
    ['menu', '--main', '%7'],
    ['toggle', 'git-map', '--main', '%7'],
    ['save', 'focus', '--main', '%7'],
    ['layout', 'side', '--main', '%7'],
  ])
})

test('/ws says what went wrong, and that it needs tmux', async ($, on) => {
  engine(on, '%7', { exitCode: 1, stdout: '', stderr: 'tmux-workspace: no block "lazygit" in the config (blocks: git-map, bg-log)\n' })
  expect(await $.command.run(ws('lazygit'))).toEqual({ text: 'no block "lazygit" in the config (blocks: git-map, bg-log)' })
})

test('outside tmux nothing runs and /ws says why', async ($, on) => {
  const { runs } = engine(on, '')
  await $.session.start({ cwd: '/w', surface: 'terminal', isInteractive: true })
  expect(await $.command.run(ws(''))).toEqual({ text: 'tmux-workspace works when Claude Code runs inside tmux.' })
  expect(cli(runs)).toEqual([])
})

test("the agent's plan goes to a file the plan block follows; a new plan shows the block", async ($, on) => {
  const { runs, files } = engine(on)
  const todos = (status: string) => [
    { content: 'Write the parser', status, activeForm: 'Writing the parser' },
    { content: 'Test it', status: 'pending', activeForm: 'Testing it' },
  ]
  const call = (status: string) =>
    $.classic.PostToolUse({ tool_name: 'TodoWrite', tool_input: { todos: todos(status) }, tool_response: {}, tool_use_id: `t-${status}` })
  await call('pending')
  const file = '/data/sessions/s1/plan.json'
  expect(JSON.parse(files[file] ?? '{}').version).toBe(1)
  expect(JSON.parse(files[file] ?? '{}').items.map((i: { subject: string }) => i.subject)).toEqual(['Write the parser', 'Test it'])
  await call('in_progress')
  expect(JSON.parse(files[file] ?? '{}').items[0].status).toBe('in_progress')
  // A new plan shows the block; an update only hands the file over, so a closed block stays closed.
  expect(cli(runs)).toEqual([
    ['event', 'plan.new', '--main', '%7', '--set', `plan=${file}`],
    ['set', '--main', '%7', '--set', `plan=${file}`],
  ])
})

test('reading or editing a file of a work in .agents hands the work over, once while it stays the same', async ($, on) => {
  const { runs } = engine(on)
  const call = (tool: string, path: string, n: number) =>
    $.classic.PostToolUse({ tool_name: tool, tool_input: { file_path: path }, tool_response: {}, tool_use_id: `w-${n}` })
  await call('Read', '/r/.agents/initializers/06-wrappers/plan.md', 1)
  await call('Edit', '/r/.agents/initializers/general-plan.md', 2)
  await call('Read', '/r/src/main.ts', 3)
  await call('Write', '/r/.agents/agents-map/02-parser/plan.md', 4)
  expect(cli(runs)).toEqual([
    ['set', '--main', '%7', '--set', 'work=/r/.agents/initializers'],
    ['set', '--main', '%7', '--set', 'work=/r/.agents/agents-map'],
  ])
})
