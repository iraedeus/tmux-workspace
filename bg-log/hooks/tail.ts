// Reading a background command's output file: whether it ended, and its last
// lines as a terminal would show them. Pure functions, shared by the mod's
// pane and the tmux TUI.

import type { BgTask } from '../types'

export type TaskState =
  | { kind: 'running' }
  | { kind: 'done'; code: number }
  | { kind: 'killed' }
  | { kind: 'missing' }

/** Claude Code ends a background command's output file with this line. */
const EXIT = /(?:^|\n)\[exited with code (-?\d+)\]\s*$/

export function exitCodeOf(tail: string): number | null {
  const m = EXIT.exec(tail)
  return m === null ? null : Number(m[1])
}

/** The tasks file's version bg-log reads; a file without one is from before versions. */
export const TASKS_VERSION = 1

function isTask(v: unknown): v is BgTask {
  if (typeof v !== 'object' || v === null) return false
  const r = v as Record<string, unknown>
  return typeof r.id === 'string' && typeof r.path === 'string' && typeof r.command === 'string' && typeof r.startedAt === 'number'
}

/**
 * A tasks file's records. One from a newer version is not guessed at: no
 * tasks, and `newer` its version. A file that cannot be read has no tasks.
 */
export function parseTasks(text: string): { tasks: BgTask[]; newer?: number } {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { tasks: [] }
  }
  if (typeof parsed !== 'object' || parsed === null) return { tasks: [] }
  const { version = TASKS_VERSION, tasks } = parsed as { version?: unknown; tasks?: unknown }
  if (typeof version === 'number' && version > TASKS_VERSION) return { tasks: [], newer: version }
  return { tasks: Array.isArray(tasks) ? tasks.filter(isTask) : [] }
}

/** Whether a task ended: its exit code from the record, else the output's exit line. */
export function stateOf(task: BgTask, tail: string | null): TaskState {
  if (task.exitCode !== undefined) return { kind: 'done', code: task.exitCode }
  if (tail === null) return { kind: 'missing' }
  const code = exitCodeOf(tail)
  if (code !== null) return { kind: 'done', code }
  if (task.stoppedAt !== undefined) return { kind: 'killed' }
  return { kind: 'running' }
}

export function isOver(state: TaskState): boolean {
  return state.kind !== 'running'
}

// CSI (ESC [ ... final), OSC (ESC ] ... BEL or ST), and two-byte escapes.
const ESCAPES = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g

/**
 * The output as lines a terminal would leave on screen: a carriage return
 * keeps what follows it (progress bars), tabs become spaces, the exit line is
 * dropped. Colors (SGR) stay unless `plain`; every other escape goes.
 */
export function displayLines(text: string, plain: boolean): string[] {
  const body = text.replace(EXIT, '')
  const lines: string[] = []
  for (const raw of body.split('\n')) {
    let line = raw.endsWith('\r') ? raw.slice(0, -1) : raw
    const cr = line.lastIndexOf('\r')
    if (cr >= 0) line = line.slice(cr + 1)
    line = line.replace(ESCAPES, seq => (!plain && /^\x1b\[[0-9;]*m$/.test(seq) ? seq : ''))
    line = line.replace(/\t/g, '    ').replace(/[\x00-\x08\x0b-\x1a\x1c-\x1f\x7f]/g, '')
    lines.push(line)
  }
  while (lines.length > 0 && lines[lines.length - 1]?.trim() === '') lines.pop()
  return lines
}

const SGR = /\x1b\[[0-9;]*m/y

/** Splits a line into SGR codes and single visible characters. */
function pieces(line: string): { text: string; isCode: boolean }[] {
  const out: { text: string; isCode: boolean }[] = []
  let i = 0
  while (i < line.length) {
    SGR.lastIndex = i
    const m = SGR.exec(line)
    if (m !== null) {
      out.push({ text: m[0], isCode: true })
      i += m[0].length
      continue
    }
    const ch = String.fromCodePoint(line.codePointAt(i) ?? 0)
    out.push({ text: ch, isCode: false })
    i += ch.length
  }
  return out
}

/** Cuts a line with SGR codes to `width` visible characters, `…` marking a cut. */
export function fitAnsi(line: string, width: number): string {
  const all = pieces(line)
  const visible = all.filter(p => !p.isCode).length
  if (visible <= width) return line
  let out = ''
  let seen = 0
  for (const p of all) {
    if (!p.isCode) {
      if (seen >= width - 1) break
      seen++
    }
    out += p.text
  }
  return width > 0 ? `${out}…` : ''
}

/** How many characters a line with SGR codes shows. */
export function widthOf(line: string): number {
  return pieces(line).filter(p => !p.isCode).length
}

export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

/** A short name for the task: its description, else the command's first words. */
export function labelOf(task: BgTask, max: number): string {
  const text = (task.description ?? '').trim() || task.command.replace(/\s+/g, ' ').trim()
  return text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1))}…`
}

export function mark(state: TaskState, frame: number): { t: string; c: string } {
  switch (state.kind) {
    case 'running':
      return { t: '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'[frame % 10] ?? '●', c: 'warning' }
    case 'done':
      return state.code === 0 ? { t: '✓', c: 'success' } : { t: `✗${state.code}`, c: 'error' }
    case 'killed':
      return { t: '■', c: 'inactive' }
    case 'missing':
      return { t: '?', c: 'inactive' }
  }
}

// The marks' colour names (shared with the tmux pane) as the terminal's own,
// for drawing in Claude Code: a terminal colour follows the terminal's theme.
const MARK_COLOURS: Record<string, string> = { warning: 'yellow', success: 'green', error: 'red', inactive: 'gray' }

/** A mark's colour name as the terminal's. */
export function terminalColor(c: string): string {
  return MARK_COLOURS[c] ?? c
}

/** The output file Claude Code names in a background Bash call's result text. */
export function outputPathIn(text: string): string | null {
  const m = /Output is being written to: (\S+?\.output)\b/.exec(text)
  return m?.[1] ?? null
}
