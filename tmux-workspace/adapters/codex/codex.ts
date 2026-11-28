// The Codex adapter's pure part (docs/adapters.md): the hooks it adds to
// Codex's hooks.json, and what each hook call does. Codex runs `hook` on its
// session and tool events; `hook.ts` reads the call and does it.

import { shellQuote } from '../../src/workspace.ts'
import type { PlanItem } from '../../src/planView.ts'

/** A command hook in Codex's hooks.json. */
export type Handler = { type: string; command?: string; timeout?: number; async?: boolean; [key: string]: unknown }
export type Group = { matcher?: string; hooks: Handler[]; [key: string]: unknown }
/** Codex's hooks.json: event name → matcher groups. Whatever else it holds is kept. */
export type HooksFile = { hooks?: Record<string, Group[]>; [key: string]: unknown }

/** How a hook of this adapter is told from the others in hooks.json. */
const OURS = /adapters\/codex\/hook'?$/

const isOurs = (h: Handler) => typeof h.command === 'string' && OURS.test(h.command)

/**
 * The groups this adapter adds. All but SessionEnd run in the background:
 * none decides anything for Codex, and SessionStart's output would become
 * the model's context. Codex always waits for SessionEnd, 3 s at most.
 */
function ourGroups(hook: string): Record<string, Group> {
  const command = shellQuote(hook)
  const bg = { type: 'command', command, async: true, timeout: 30 }
  return {
    SessionStart: { matcher: 'startup|resume', hooks: [bg] },
    SessionEnd: { hooks: [{ type: 'command', command, timeout: 3 }] },
    PostToolUse: { matcher: '^(Bash|update_plan)$', hooks: [bg] },
    Stop: { hooks: [bg] },
  }
}

/** hooks.json without this adapter's hooks; groups and events left empty go too. */
export function removeHooks(file: HooksFile): HooksFile {
  const hooks: Record<string, Group[]> = {}
  for (const [event, groups] of Object.entries(file.hooks ?? {})) {
    const kept = groups.map(g => ({ ...g, hooks: g.hooks.filter(h => !isOurs(h)) })).filter(g => g.hooks.length > 0)
    if (kept.length > 0) hooks[event] = kept
  }
  return { ...file, hooks }
}

/** hooks.json with this adapter's hooks, running `hook`; its earlier ones replaced. */
export function addHooks(file: HooksFile, hook: string): HooksFile {
  const out = removeHooks(file)
  const hooks = out.hooks ?? {}
  for (const [event, group] of Object.entries(ourGroups(hook))) hooks[event] = [...(hooks[event] ?? []), group]
  return { ...out, hooks }
}

/** Whether a shell command (a string, or argv) runs git. */
export function isGitCommand(command: unknown): boolean {
  const text = Array.isArray(command) ? command.join(' ') : command
  return typeof text === 'string' && /(^|[\s;&|(])git(\s|$)/.test(text)
}

const STATUSES: readonly string[] = ['pending', 'in_progress', 'completed']

/** update_plan's arguments as plan items, numbered by step; null when they hold no plan. */
export function planFromUpdate(input: unknown): PlanItem[] | null {
  const plan = typeof input === 'object' && input !== null ? (input as { plan?: unknown }).plan : undefined
  if (!Array.isArray(plan)) return null
  return plan.flatMap((s, i) => {
    const r = typeof s === 'object' && s !== null ? (s as Record<string, unknown>) : {}
    if (typeof r.step !== 'string' || r.step === '') return []
    const status = typeof r.status === 'string' && STATUSES.includes(r.status) ? (r.status as PlanItem['status']) : 'pending'
    return [{ id: String(i + 1), subject: r.step, status }]
  })
}

/**
 * The tmux pane `pid` runs in: the first of its ancestors that is a pane's
 * process. For a hook Codex starts without TMUX_PANE in its environment.
 */
export function paneOf(pid: number, panes: ReadonlyMap<number, string>, parent: (pid: number) => number | undefined): string | null {
  const seen = new Set<number>()
  for (let p: number | undefined = pid; p !== undefined && p > 1 && !seen.has(p); p = parent(p)) {
    seen.add(p)
    const pane = panes.get(p)
    if (pane !== undefined) return pane
  }
  return null
}

/** One hook call, as Codex hands it on stdin. */
export type HookCall = { hook_event_name?: string; session_id?: string; source?: string; tool_name?: string; tool_input?: unknown; [key: string]: unknown }

export type Action =
  | { kind: 'attach' }
  | { kind: 'detach' }
  | { kind: 'event'; name: string }
  | { kind: 'plan'; items: PlanItem[] }
  | { kind: 'nothing' }

/** What a hook call does in the workspace. */
export function whatToDo(call: HookCall): Action {
  switch (call.hook_event_name) {
    case 'SessionStart':
      // clear, compact and fork go on in the same pane: it is attached already.
      return call.source === 'startup' || call.source === 'resume' ? { kind: 'attach' } : { kind: 'nothing' }
    case 'SessionEnd':
      return { kind: 'detach' }
    case 'Stop':
      return { kind: 'event', name: 'turn.end' }
    case 'PostToolUse': {
      if (call.tool_name === 'update_plan') {
        const items = planFromUpdate(call.tool_input)
        return items === null ? { kind: 'nothing' } : { kind: 'plan', items }
      }
      const command = typeof call.tool_input === 'object' && call.tool_input !== null ? (call.tool_input as { command?: unknown }).command : undefined
      return call.tool_name === 'Bash' && isGitCommand(command) ? { kind: 'event', name: 'git.change' } : { kind: 'nothing' }
    }
    default:
      return { kind: 'nothing' }
  }
}
