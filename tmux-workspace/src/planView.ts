// The plan block's picture: a heading with the count done, then one line per
// task, the one in progress in its present tense. Pure, in terminal colours.

export type PlanItem = { id: string; subject: string; status: 'pending' | 'in_progress' | 'completed'; activeForm?: string }

const SGR = { reset: '\x1b[0m', bold: '\x1b[1m', dim: '\x1b[2m', green: '\x1b[32m', yellow: '\x1b[33m', gray: '\x1b[90m' }

function cut(s: string, max: number): string {
  const chars = Array.from(s)
  if (max <= 0) return ''
  return chars.length <= max ? s : `${chars.slice(0, max - 1).join('')}…`
}

/**
 * The lines of the block, `rows` at most and `columns` wide. When the list is
 * longer than the block, it scrolls to keep the task in progress in view.
 */
export function renderPlan(items: readonly PlanItem[], columns: number, rows: number): string[] {
  if (items.length === 0) return [` ${SGR.dim}No plan yet: it shows when Claude makes one.${SGR.reset}`]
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
