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

// /clear (and /new) or /resume ends the conversation, but Claude Code goes on
// in the same pane and no session.start follows: the blocks stay.
test('/clear and /resume keep the blocks: Claude Code goes on in its pane', async ($, on) => {
  const { runs } = engine(on)
  await $.session.start({ cwd: '/w', surface: 'terminal', isInteractive: true })
  await new Promise(resolve => setTimeout(resolve, 50))
  await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } })
  await $.session.end({ reason: 'resume', sessionId: 's2', resume: { id: 's2' } })
  expect(cli(runs)).toEqual([['attach', '--main', '%7', '--agent', 'claude-code']])
  await $.session.end({ reason: 'prompt_input_exit', sessionId: 's3', resume: { id: 's3' } })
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
  engine(on, '%7', { exitCode: 1, stdout: '', stderr: 'tmux-workspace: no block "lazygit" in the config (blocks: git-map, plan)\n' })
  expect(await $.command.run(ws('lazygit'))).toEqual({ text: 'no block "lazygit" in the config (blocks: git-map, plan)' })
})

test('outside tmux nothing runs and /ws says why', async ($, on) => {
  const { runs } = engine(on, '')
  await $.session.start({ cwd: '/w', surface: 'terminal', isInteractive: true })
  expect(await $.command.run(ws(''))).toEqual({ text: 'tmux-workspace works when Claude Code runs inside tmux.' })
  expect(cli(runs)).toEqual([])
})

test('the task tools hand the workspace nothing: there is no plan block', async ($, on) => {
  const { runs, files } = engine(on)
  const todos = [{ content: 'Write the parser', status: 'pending', activeForm: 'Writing the parser' }]
  await $.classic.PostToolUse({ tool_name: 'TodoWrite', tool_input: { todos }, tool_response: {}, tool_use_id: 't-1' })
  expect(cli(runs)).toEqual([])
  expect(Object.keys(files)).toEqual([])
})

test('a turn: its start and its end, and a permission asked, are events; other notifications are not', async ($, on) => {
  const { runs } = engine(on)
  on('classic.UserPromptSubmit', () => ({}))
  on('classic.Stop', () => ({}))
  on('classic.Notification', () => ({}))
  await $.classic.UserPromptSubmit({ hook_event_name: 'UserPromptSubmit', prompt: 'hi', session_id: 's1', transcript_path: '/t', cwd: '/w' } as never)
  await $.classic.Notification({ hook_event_name: 'Notification', message: 'Claude needs your permission to use Bash', notification_type: 'permission_prompt', session_id: 's1', transcript_path: '/t', cwd: '/w' } as never)
  await $.classic.Notification({ hook_event_name: 'Notification', message: 'Claude is waiting for your input', notification_type: 'idle_prompt', session_id: 's1', transcript_path: '/t', cwd: '/w' } as never)
  await $.classic.Stop({ hook_event_name: 'Stop', stop_hook_active: false, session_id: 's1', transcript_path: '/t', cwd: '/w' } as never)
  await new Promise(resolve => setTimeout(resolve, 50))
  expect(cli(runs)).toEqual([
    ['event', 'turn.start', '--main', '%7'],
    ['event', 'agent.ask', '--main', '%7'],
    ['event', 'turn.end', '--main', '%7'],
  ])
})

test('a session that ends for any other reason (a logout, say) hides the blocks', async ($, on) => {
  const { runs } = engine(on)
  await $.session.end({ reason: 'logout', sessionId: 's1', resume: { id: 's1' } })
  expect(cli(runs)).toEqual([['detach', '--main', '%7']])
})

test('an attach that fails says why in a toast, and Claude Code goes on', async ($, on) => {
  const { toasts } = engine(on, '%7', { exitCode: 1, stdout: '', stderr: 'tmux-workspace: the tmux server is 3.4; the workspace needs 3.8 or newer\n' })
  await $.session.start({ cwd: '/w', surface: 'terminal', isInteractive: true })
  await new Promise(resolve => setTimeout(resolve, 50))
  expect(toasts).toEqual(['tmux-workspace: the tmux server is 3.4; the workspace needs 3.8 or newer'])
})

test('/ws help says what /ws takes, and runs nothing', async ($, on) => {
  const { runs } = engine(on)
  const answer = await $.command.run(ws('help'))
  expect(String((answer as { text?: unknown }).text)).toContain('/ws opens the menu')
  expect(cli(runs)).toEqual([])
})
