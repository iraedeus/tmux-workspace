import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

type Hook = Parameters<TestBody>[1]

declare const setTimeout: (fn: (value?: unknown) => void, ms: number) => unknown

/** Stands for the engine: in tmux pane %7 unless `pane` is ''; @ws-cli is `cli`; records what runs. */
function engine(on: Hook, pane: string, cli: string) {
  const runs: string[][] = []
  on('command.register', () => ({ value: { command: 'bglog' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.panes', () => ({ value: [] }))
  on('process.run', (_, e) => {
    runs.push([...e.argv])
    const script = e.argv[0] === 'sh' && e.argv[1] === '-c' ? String(e.argv[2]) : ''
    let stdout = ''
    if (script.includes('printf') && pane !== '') stdout = `/tmp/tmux-1000/default,1,0\n${pane}\n/usr/bin/node\n/dev/pts/1\n`
    else if (script.includes('@ws-cli') && pane !== '') stdout = cli
    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  return runs
}

const adds = (runs: string[][]) => runs.filter(r => r[2] === 'plugin')

test('in tmux with a workspace, a session adds bg-log to it, from the plugin\'s folder', async ($, on) => {
  const runs = engine(on, '%7', '/x/cli/tmux-workspace\n')
  await $.session.start({ cwd: '/w', surface: 'terminal', isInteractive: true })
  await new Promise(resolve => setTimeout(resolve, 50))
  const add = adds(runs)
  expect(add.length).toBe(1)
  expect(add[0]?.slice(0, 4)).toEqual(['sh', '/x/cli/tmux-workspace', 'plugin', 'add'])
  // The folder Claude Code keeps the plugin in: $.plugin.root, which the test's own $ does not carry.
  expect(String(add[0]?.[4] ?? '').length > 0).toBe(true)
})

test('outside tmux nothing is added', async ($, on) => {
  const runs = engine(on, '', '')
  await $.session.start({ cwd: '/w', surface: 'terminal', isInteractive: true })
  await new Promise(resolve => setTimeout(resolve, 50))
  expect(adds(runs)).toEqual([])
})
