// The Claude Code adapter (docs/adapters.md), loaded as this plugin's mod:
// attaches Claude Code's tmux pane when a session starts, detaches when it
// ends, writes the plan file from Claude's task tools, hands over the work of
// .agents Claude reads or edits, and answers /ws.
// Everything in tmux is done by the tmux-workspace command.

import type { EngineInterface, Register } from 'claude-code'

import { applyCall, isFresh } from './plan'
import type { PlanItem } from './plan'
import { workOf } from './work'

type $T = EngineInterface

const USAGE = '/ws opens the menu; /ws <block> shows or hides a block; /ws layout <name>; /ws layouts|save|restore|list'

// The agent's plan this session, as the task tools built it. A hot reload
// starts it over; the next task call writes the whole of it again.
let plan: PlanItem[] = []

// The work of .agents last handed over, so a run of reads in it hands it once.
let lastWork = ''

/** The session's plan file, in this mod's data folder. */
async function planFile($: $T): Promise<string> {
  const dir = (await $.process.hookEnv()).CLAUDE_PLUGIN_DATA
  if (dir === undefined || dir === '') throw new Error('no plugin data folder')
  return `${dir}/sessions/${await $.session.id()}/plan.json`
}

/** Claude Code's tmux pane, or '' outside tmux. */
async function tmuxPane($: $T): Promise<string> {
  const res = await $.process.run(['sh', '-c', '[ -n "$TMUX" ] && printf %s "$TMUX_PANE" || true'])
  return res.stdout.trim()
}

async function ws($: $T, args: string[]) {
  return $.process.run(['sh', `${$.plugin.root}/cli/tmux-workspace`, ...args], { timeoutMs: 15000 })
}

/** The command line /ws runs: the menu, a layout command, or a block to toggle. */
export function wsArgs(words: readonly string[]): string[] {
  const [first, ...rest] = words
  if (first === undefined) return ['menu']
  if (['save', 'restore', 'list', 'layout', 'layouts'].includes(first)) return [first, ...rest]
  return ['toggle', first]
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'ws', description: USAGE, argumentHint: '[block|layout <name>|layouts|save|restore|list]' })
    const pane = await tmuxPane($)
    if (pane !== '') {
      void ws($, ['attach', '--main', pane, '--agent', 'claude-code'])
        .then(res => {
          if (res.exitCode !== 0) $.ui.toast(res.stderr.trim() || 'tmux-workspace did not start')
        })
        .catch(() => undefined)
    }
    return next(e)
  })

  on('session.end', async ($, e, next) => {
    try {
      const pane = await tmuxPane($)
      if (pane !== '') await ws($, ['detach', '--main', pane])
    } catch {
      // tmux is gone already.
    }
    return next(e)
  })

  // The plan block's file: every task call rewrites it, and a new plan shows
  // the block; an update only hands the file over, so a closed block stays closed.
  on('classic.PostToolUse', { tool_name: /^(TodoWrite|TaskCreate|TaskUpdate|TaskList)$/ }, async ($, e, next) => {
    const result = await next(e)
    try {
      const after = applyCall(plan, e.tool_name, e.tool_input, e.tool_response)
      if (after !== null) {
        const fresh = isFresh(plan, after)
        plan = after
        const file = await planFile($)
        await $.fs.write(file, JSON.stringify({ version: 1, items: after }))
        const pane = await tmuxPane($)
        if (pane !== '') {
          await ws($, fresh ? ['event', 'plan.new', '--main', pane, '--set', `plan=${file}`] : ['set', '--main', pane, '--set', `plan=${file}`])
        }
      }
    } catch {
      // The plan block shows the last plan it could read.
    }
    return result
  })

  // The agents-map block shows the work the agent is busy with: the one whose
  // files in .agents it read or changed last.
  on('classic.PostToolUse', { tool_name: /^(Read|Edit|Write|MultiEdit|NotebookEdit)$/ }, async ($, e, next) => {
    const result = await next(e)
    try {
      const work = workOf(e.tool_input)
      if (work !== undefined && work !== lastWork) {
        const pane = await tmuxPane($)
        if (pane !== '') {
          const res = await ws($, ['set', '--main', pane, '--set', `work=${work}`])
          if (res.exitCode === 0) lastWork = work
        }
      }
    } catch {
      // The block goes by the branch then.
    }
    return result
  })

  on('command.run', { command: 'ws' }, async ($, e) => {
    const pane = await tmuxPane($)
    if (pane === '') return { text: 'tmux-workspace works when Claude Code runs inside tmux.' }
    const words = e.args.trim() === '' ? [] : e.args.trim().split(/\s+/)
    if (words[0] === 'help') return { text: USAGE }
    const res = await ws($, [...wsArgs(words), '--main', pane])
    if (res.exitCode !== 0) return { text: res.stderr.trim().replace(/^tmux-workspace: /, '') || 'tmux-workspace failed' }
    const out = res.stdout.trim()
    return out === '' || out === 'shown' || out === 'hidden' ? {} : { text: out }
  })
}
