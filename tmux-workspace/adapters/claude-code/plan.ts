// The agent's plan as the task tools build it: TodoWrite hands the whole list,
// TaskCreate and TaskUpdate change one task, TaskList the list as Claude Code
// keeps it. Pure: the mod feeds it the calls and writes the result for the
// plan block.

export type PlanStatus = 'pending' | 'in_progress' | 'completed'

export type PlanItem = { id: string; subject: string; status: PlanStatus; activeForm?: string }

const STATUSES: readonly string[] = ['pending', 'in_progress', 'completed']

function record(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

function text(v: unknown): string | undefined {
  return typeof v === 'string' && v !== '' ? v : undefined
}

function status(v: unknown): PlanStatus | undefined {
  return typeof v === 'string' && STATUSES.includes(v) ? (v as PlanStatus) : undefined
}

/** The plan after one tool call, or null when the call changes no plan. */
export function applyCall(plan: readonly PlanItem[], tool: string, input: unknown, response: unknown): PlanItem[] | null {
  const inp = record(input)
  const res = record(response)
  if (tool === 'TodoWrite') {
    if (!Array.isArray(inp?.todos)) return null
    return inp.todos.flatMap((t, i) => {
      const r = record(t)
      const subject = text(r?.content)
      if (subject === undefined) return []
      const activeForm = text(r?.activeForm)
      return [{ id: String(i + 1), subject, status: status(r?.status) ?? 'pending', ...(activeForm === undefined ? {} : { activeForm }) }]
    })
  }
  if (tool === 'TaskCreate') {
    const task = record(res?.task)
    const id = text(task?.id)
    const subject = text(task?.subject) ?? text(inp?.subject)
    if (id === undefined || subject === undefined) return null
    const activeForm = text(inp?.activeForm)
    return [...plan.filter(i => i.id !== id), { id, subject, status: 'pending', ...(activeForm === undefined ? {} : { activeForm }) }]
  }
  if (tool === 'TaskUpdate') {
    const id = text(res?.taskId) ?? text(inp?.taskId)
    if (res?.success !== true || id === undefined) return null
    if (inp?.status === 'deleted') return plan.filter(i => i.id !== id)
    return plan.map(i => {
      if (i.id !== id) return i
      const subject = text(inp?.subject) ?? i.subject
      const activeForm = text(inp?.activeForm) ?? i.activeForm
      return { ...i, subject, status: status(inp?.status) ?? i.status, ...(activeForm === undefined ? {} : { activeForm }) }
    })
  }
  if (tool === 'TaskList') {
    if (!Array.isArray(res?.tasks)) return null
    return res.tasks.flatMap(t => {
      const r = record(t)
      const id = text(r?.id)
      const subject = text(r?.subject)
      if (id === undefined || subject === undefined) return []
      const activeForm = plan.find(i => i.id === id)?.activeForm
      return [{ id, subject, status: status(r?.status) ?? 'pending', ...(activeForm === undefined ? {} : { activeForm }) }]
    })
  }
  return null
}

/** Whether a new plan begins: nothing was left to do, and now something is. */
export function isFresh(before: readonly PlanItem[], after: readonly PlanItem[]): boolean {
  const open = (p: readonly PlanItem[]) => p.some(i => i.status !== 'completed')
  return !open(before) && open(after)
}
