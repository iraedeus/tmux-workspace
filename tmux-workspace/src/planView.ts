// The plan block's picture: a heading with the count done, then one line per
// task, the one in progress in its present tense; and the plan file it reads.
// Pure, in terminal colours. The file's format is in docs/formats.md.

export type PlanItem = { id: string; subject: string; status: 'pending' | 'in_progress' | 'completed'; activeForm?: string }

/** The plan file's version this block reads; a file without one is from before versions. */
export const PLAN_VERSION = 1

const STATUSES: readonly string[] = ['pending', 'in_progress', 'completed']

function planItem(v: unknown): PlanItem | null {
  if (typeof v !== 'object' || v === null) return null
  const r = v as Record<string, unknown>
  if (typeof r.id !== 'string' || typeof r.subject !== 'string' || r.subject === '') return null
  if (typeof r.status !== 'string' || !STATUSES.includes(r.status)) return null
  const item: PlanItem = { id: r.id, subject: r.subject, status: r.status as PlanItem['status'] }
  return typeof r.activeForm === 'string' && r.activeForm !== '' ? { ...item, activeForm: r.activeForm } : item
}

/**
 * A plan file's tasks. One from a newer version is not guessed at: no tasks,
 * and `newer` its version. A file that cannot be read is no plan yet.
 */
export function parsePlan(text: string): { items: PlanItem[]; newer?: number } {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { items: [] }
  }
  if (typeof parsed !== 'object' || parsed === null) return { items: [] }
  const { version = PLAN_VERSION, items } = parsed as { version?: unknown; items?: unknown }
  if (typeof version === 'number' && version > PLAN_VERSION) return { items: [], newer: version }
  if (!Array.isArray(items)) return { items: [] }
  return { items: items.flatMap(i => planItem(i) ?? []) }
}

const SGR = { reset: '\x1b[0m', bold: '\x1b[1m', dim: '\x1b[2m', green: '\x1b[32m', yellow: '\x1b[33m', gray: '\x1b[90m' }

function cut(s: string, max: number): string {
  const chars = Array.from(s)
  if (max <= 0) return ''
  return chars.length <= max ? s : `${chars.slice(0, max - 1).join('')}…`
}

/**
 * The lines of the block, `rows` at most and `columns` wide. When the list is
 * longer than the block, it scrolls to keep the task in progress in view.
 * `newer`: the file's version, when it is newer than the block reads.
 */
export function renderPlan(items: readonly PlanItem[], columns: number, rows: number, newer?: number): string[] {
  if (newer !== undefined) return [` ${SGR.yellow}The plan file is version ${newer}: update tmux-workspace.${SGR.reset}`]
  if (items.length === 0) return [` ${SGR.dim}No plan yet: it shows when the agent makes one.${SGR.reset}`]
  const done = items.filter(i => i.status === 'completed').length
  const head = ` ${SGR.bold}${done}/${items.length}${SGR.reset}${SGR.dim} done${SGR.reset}`
  const room = Math.max(1, rows - 1)
  const at = Math.max(0, items.findIndex(i => i.status !== 'completed'))
  const start = Math.max(0, Math.min(at - 1, items.length - room))
  const width = Math.max(4, columns - 4)
  const lines = items.slice(start, start + room).map(i => {
    if (i.status === 'completed') return ` ${SGR.green}✓${SGR.reset} ${SGR.dim}${cut(i.subject, width)}${SGR.reset}`
    if (i.status === 'in_progress') return ` ${SGR.yellow}●${SGR.reset} ${SGR.bold}${cut(i.activeForm ?? i.subject, width)}${SGR.reset}`
    return ` ${SGR.gray}○${SGR.reset} ${cut(i.subject, width)}`
  })
  return [head, ...lines]
}
