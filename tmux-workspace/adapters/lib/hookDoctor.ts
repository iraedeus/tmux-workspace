// doctor's line for an adapter whose hooks are in the agent's hooks.json:
// installed, from this copy, and its hooks run and find the pane, read from
// the hooks file and the adapter's hook.log.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { DoctorLine } from '../../src/kit.ts'
import { stateDirOf } from './hookIo.ts'

/** An agent's adapter as found: is the agent there, our hooks' commands, its hook log's lines. */
export type AgentFacts = { present: boolean; hooksPath: string; hooks: string[]; log: string[] }

/** The facts of adapter `adapter`: `commands` reads our hooks' commands from its hooks file (a file it cannot read: none). */
export function gatherAgentFacts(env: NodeJS.ProcessEnv, adapter: string, present: boolean, hooksPath: string, commands: () => string[]): AgentFacts {
  let hooks: string[] = []
  try {
    hooks = commands()
  } catch {
    // A hooks file it cannot read: as good as none, for this report.
  }
  return { present, hooksPath, hooks, log: lines(join(stateDirOf(env, adapter), 'hook.log')) }
}

function lines(path: string): string[] {
  try {
    return readFileSync(path, 'utf8').split('\n').filter(l => l.trim() !== '')
  } catch {
    return []
  }
}

/** The program a hook command runs: its first word, unquoted. */
function program(command: string): string {
  const m = /^'((?:[^']|'\\'')*)'|^(\S+)/.exec(command.trim())
  return (m?.[1]?.replaceAll(`'\\''`, "'") ?? m?.[2] ?? '').trim()
}

/** A hook log's line: when, which call, what it found and did, and any error. */
function parseLog(line: string): { at: string; event: string; pane: string; error?: string } {
  const m = /^(\S+) (\S+)(?: \S+)*? pane (\S+) by \S+ -> .*?\d+ms(?: error: (.*))?$/.exec(line)
  return m === null ? { at: '', event: '', pane: '' } : { at: m[1] ?? '', event: m[2] ?? '', pane: m[3] ?? '', ...(m[4] === undefined ? {} : { error: m[4] }) }
}

/**
 * An agent's adapter: installed, from this copy (its hooks run `hook`), and
 * its hooks run and find the pane; none when neither the agent nor the
 * hooks are there. `trust`: what makes the agent run new hooks; `first`: what
 * to try before starting it again.
 */
export function agentLine(label: string, adapter: string, a: AgentFacts, hook: string, trust: string, first = ''): DoctorLine | undefined {
  if (!a.present && a.hooks.length === 0) return undefined
  const install = `tmux-workspace adapter install ${adapter}`
  if (a.hooks.length === 0) return { mark: 'warn', text: `${label}: the adapter is not installed`, fix: install }
  const others = a.hooks.map(program).filter(p => p !== hook)
  if (others.length > 0) return { mark: 'warn', text: `${label}: its hooks run ${[...new Set(others)].join(', ')}, not this copy's`, fix: `${install}${trust === '' ? '' : `, then ${trust}`}` }
  const calls = a.log.map(parseLog)
  const then = (rest: string) => [first, rest].filter(s => s !== '').join('; if that does not do it, ')
  if (calls.length === 0) return { mark: 'warn', text: `${label}: no hook has run yet (${a.hooksPath})`, fix: then(`start it in tmux${trust === '' ? '' : `; ${trust}`}`) }
  const starts = calls.filter(c => c.event === 'SessionStart')
  const start = starts.at(-1)
  if (start === undefined) {
    const seen = [...new Set(calls.map(c => c.event))].join(', ')
    return { mark: 'warn', text: `${label}: hooks ran (${seen}) but never SessionStart, so no pane was attached`, fix: then(trust === '' ? 'start it again in tmux' : trust) }
  }
  if (start.error !== undefined) return { mark: 'warn', text: `${label}: the last start failed: ${start.error}`, fix: 'start it again inside tmux' }
  if (start.pane === 'none') return { mark: 'warn', text: `${label}: the last start found no tmux pane`, fix: 'start it inside tmux' }
  return { mark: 'ok', text: `${label}: hooks run; the last start attached ${start.pane} (${start.at})` }
}
