// The Antigravity adapter's pure part (docs/adapters.md): its entry in
// Antigravity's hooks.json, and what each hook call does. Antigravity CLI
// (agy) runs `hook <event>` on its hooks; `hook.ts` reads the call, finds
// the pane and does it.

import { shellQuote } from '../../src/kit.ts'
import { isGitCommand } from '../codex/codex.ts'
import { nameOf } from '../lib/panes.ts'
import type { Proc } from '../lib/panes.ts'

/** Antigravity's hooks.json: named entries, each event → handlers (or matcher groups for tool events). */
export type HooksFile = Record<string, unknown>

/** The name of this adapter's entry. */
export const ENTRY = 'tmux-workspace'

/**
 * The entry: attach on SessionStart, git.change after run_command runs git,
 * turn.start on UserPromptSubmit, agent.ask on Notification, turn.end on Stop. agy waits for each, 10 s at most:
 * the hook answers at once and does the work apart. Antigravity has no end
 * of session: the hook leaves a waiter that detaches once agy ends.
 */
function ourEntry(hook: string): Record<string, unknown> {
  const handler = (event: string) => ({ type: 'command', command: `${shellQuote(hook)} ${event}`, timeout: 10 })
  return {
    SessionStart: [handler('SessionStart')],
    PostToolUse: [{ matcher: '^run_command$', hooks: [handler('PostToolUse')] }],
    UserPromptSubmit: [handler('UserPromptSubmit')],
    Notification: [handler('Notification')],
    Stop: [handler('Stop')],
  }
}

/** The commands of this adapter's entry, each once: none when it is not installed. */
export function ourCommands(file: HooksFile): string[] {
  const out = new Set<string>()
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) v.forEach(walk)
    else if (typeof v === 'object' && v !== null) {
      const r = v as Record<string, unknown>
      if (typeof r.command === 'string') out.add(r.command)
      Object.values(r).forEach(walk)
    }
  }
  walk(file[ENTRY])
  return [...out]
}

export function addHooks(file: HooksFile, hook: string): HooksFile {
  return { ...removeHooks(file), [ENTRY]: ourEntry(hook) }
}

export function removeHooks(file: HooksFile): HooksFile {
  const { [ENTRY]: _, ...rest } = file
  return rest
}

/** agy's TUI: agy, not its ACP server, its daemons or its subcommands. */
export function isAgyTui(p: Proc): boolean {
  return nameOf(p) === 'agy' && !['acp', 'remote-control', 'mic-serve', 'mcp', 'plugin', 'plugins'].includes(p.args[1] ?? '')
}

/** One hook call, as agy hands it on stdin. */
export type AgyCall = {
  hookEventName?: string
  conversationId?: string
  cwd?: string
  workspacePaths?: string[]
  toolCall?: { name?: string; args?: Record<string, unknown> }
  [key: string]: unknown
}

export type Action = { kind: 'attach' } | { kind: 'event'; name: string } | { kind: 'nothing' }

/** What a call does in the workspace: `event` is the hook's argument, else the call's own name for it. */
export function whatToDo(event: string, call: AgyCall): Action {
  switch (event || call.hookEventName) {
    case 'SessionStart':
      return { kind: 'attach' }
    case 'Stop':
      return { kind: 'event', name: 'turn.end' }
    case 'UserPromptSubmit':
      return { kind: 'event', name: 'turn.start' }
    case 'Notification':
      return { kind: 'event', name: 'agent.ask' }
    case 'PostToolUse':
      return call.toolCall?.name === 'run_command' && isGitCommand(call.toolCall.args?.CommandLine) ? { kind: 'event', name: 'git.change' } : { kind: 'nothing' }
    default:
      return { kind: 'nothing' }
  }
}

/** The folder the agent works in: the call's cwd, else its first workspace. */
export function folderOf(call: AgyCall): string {
  return typeof call.cwd === 'string' && call.cwd !== '' ? call.cwd : (call.workspacePaths?.[0] ?? '')
}
