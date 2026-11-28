// The Claude Code adapter (docs/adapters.md), loaded as this plugin's mod:
// attaches Claude Code's tmux pane when a session starts, detaches when it
// ends, tells the start and the end of each turn and a permission asked
// (turn.start, turn.end, agent.ask), and answers /ws.
// Everything in tmux is done by the tmux-workspace command.

import type { EngineInterface, Register } from 'claude-code'

type $T = EngineInterface

const USAGE = '/ws opens the menu; /ws <block> shows or hides a block; /ws layout <name>; /ws layouts|save|restore|list'

/** Claude Code's tmux pane, or '' outside tmux. */
async function tmuxPane($: $T): Promise<string> {
  const res = await $.process.run(['sh', '-c', '[ -n "$TMUX" ] && printf %s "$TMUX_PANE" || true'])
  return res.stdout.trim()
}

async function ws($: $T, args: string[]) {
  return $.process.run(['sh', `${$.plugin.root}/cli/tmux-workspace`, ...args], { timeoutMs: 15000 })
}

/** Sends an event for Claude Code's pane without holding Claude Code up; outside tmux, nothing. */
function tell($: $T, name: string): void {
  void tmuxPane($)
    .then(pane => (pane === '' ? undefined : ws($, ['event', name, '--main', pane])))
    .catch(() => undefined)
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
    // /clear (/new) and /resume end the conversation, not Claude Code: it goes
    // on in the same pane and no session.start comes to attach it again.
    if (e.reason === 'clear' || e.reason === 'resume') return next(e)
    try {
      const pane = await tmuxPane($)
      if (pane !== '') await ws($, ['detach', '--main', pane])
    } catch {
      // tmux is gone already.
    }
    return next(e)
  })

  on('classic.UserPromptSubmit', async ($, e, next) => {
    tell($, 'turn.start')
    return next(e)
  })

  on('classic.Stop', async ($, e, next) => {
    const result = await next(e)
    tell($, 'turn.end')
    return result
  })

  // A permission asked is the agent waiting for you; its other notifications
  // (idle after a turn, say) follow a turn.end already.
  on('classic.Notification', async ($, e, next) => {
    const result = await next(e)
    if (e.notification_type === 'permission_prompt') tell($, 'agent.ask')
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
