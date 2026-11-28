// The plans of a work in `.agents`, as the stage-pipeline skills write them:
// a general plan of stages and a plan per stage of subtasks in layers. Pure:
// text in, model out. The skills' format is the one their section «Статусы и
// зависимости в планах» gives; plans written before it are read by their words.

export type Status = 'waiting' | 'planned' | 'spec' | 'in_progress' | 'done' | 'cancelled'

export type StatusField = { status: Status; commit?: string }

export type Deps = { ids: string[]; layers: number[] }

// The words of the format, each the first word of the field.
const WORDS: readonly [RegExp, Status][] = [
  [/^ожидает/, 'waiting'],
  [/^план(?![а-яё])/, 'planned'],
  [/^спека/, 'spec'],
  [/^в работе/, 'in_progress'],
  [/^принято/, 'done'],
  [/^отменено/, 'cancelled'],
]

// Words of plans from before the format, looked for anywhere, in this order.
const OLD_WORDS: readonly [RegExp, Status][] = [
  [/(^|[^а-яё])отмен[её]н/, 'cancelled'],
  [/(^|[^а-яё])(принят|выполнен|закоммичен|влит)/, 'done'],
  [/(^|[^а-яё])в работе/, 'in_progress'],
  [/(^|[^а-яё])согласован/, 'planned'],
]

const HASH = /^[0-9a-f]{7,40}$/

/** The status of a `**Статус:**` line or cell, and the commit it names. */
export function parseStatus(text: string): StatusField {
  const t = text.trim().toLowerCase()
  const status = WORDS.find(([re]) => re.test(t))?.[1] ?? OLD_WORDS.find(([re]) => re.test(t))?.[1] ?? 'waiting'
  const commit = [...text.matchAll(/`([^`]+)`/g)].map(m => m[1] ?? '').find(c => HASH.test(c))
  return commit === undefined ? { status } : { status, commit }
}

function range(from: string, to: string): string[] {
  const a = /^([A-Z]?)(\d+)$/.exec(from)
  const b = /^([A-Z]?)(\d+)$/.exec(to)
  if (a === null || b === null || a[1] !== b[1]) return [from, to]
  const width = (a[2] ?? '').length
  const out: string[] = []
  for (let n = Number(a[2]); n <= Number(b[2]); n++) out.push(`${a[1]}${String(n).padStart(width, '0')}`)
  return out
}

/**
 * The dependencies of a `**Зависит:**` line or cell: subtask ids (`S01`,
 * `P0`), stage numbers (`01`), ranges (`S01–S04`) and whole layers (`слой 1`).
 * Only the first sentence counts: plans from before the format go on there
 * with the files the subtask touches.
 */
export function parseDeps(text: string): Deps {
  const first = (text.split(/\.(\s|$)/)[0] ?? '').replace(/`[^`]*`/g, ' ')
  const ids: string[] = []
  const layers: number[] = []
  const token = /([A-Z]\d{1,3}|\d{2})\s*[–-]\s*([A-Z]\d{1,3}|\d{2})|слой\s+(\d+)|(?<![\w-])([A-Z]\d{1,3}|\d{2})(?![\w-])/g
  for (const m of first.matchAll(token)) {
    if (m[1] !== undefined && m[2] !== undefined) ids.push(...range(m[1], m[2]))
    else if (m[3] !== undefined) layers.push(Number(m[3]))
    else if (m[4] !== undefined) ids.push(m[4])
  }
  return { ids: [...new Set(ids)], layers: [...new Set(layers)] }
}

/** A stage as the general plan gives it. Its status is absent when no line gives one. */
export type PlannedStage = { id: string; name?: string; title: string; line: number; status?: StatusField; deps: string[] }

export type GeneralPlan = { title?: string; stages: PlannedStage[] }

const STAGE_HEADING = /^(#{2,4})\s+Этап\s+(\d+)\.?\s*(?:`([^`]+)`)?\s*(?:[—–-]\s*)?(.*)$/
const STATUS_LINE = /^\s*(?:[-*]\s+)?\*\*Статус\s*[:.]?\*\*\s*[:.]?\s*(.*)$/
const DEPS_LINE = /^\s*(?:[-*]\s+)?\*\*(?:Зависит(?:\s+от)?|Зависимости)\s*[:.]?\*\*\s*[:.]?\s*(.*)$/
const ARROWS_LINE = /Зависимост[а-яё]*\s*:\s*`?([^`]*→[^`]*)`?/

/** Text of a heading as shown: without backquotes. */
function plain(s: string): string {
  return s.replace(/`/g, '').trim()
}

function stageNumber(n: string): string {
  return n.padStart(2, '0')
}

/**
 * Stages from one line of arrows, as plans before the format wrote them:
 * `01 → 02 → {03, 04} → 05`. Each stage depends on every stage of the group
 * before it.
 */
function arrowDeps(lines: readonly string[]): Map<string, string[]> {
  const deps = new Map<string, string[]>()
  const line = lines.map(l => ARROWS_LINE.exec(l)).find(m => m !== null)
  if (line === undefined) return deps
  const groups = (line[1] ?? '').split('→').map(g => [...g.matchAll(/\d+/g)].map(m => stageNumber(m[0])))
  groups.forEach((group, i) => {
    for (const id of group) deps.set(id, i === 0 ? [] : (groups[i - 1] ?? []))
  })
  return deps
}

/**
 * The stages of a general plan: headings `### Этап NN. `NN-имя` — название`
 * with the `**Статус:**` and `**Зависит:**` lines under them. A stage whose
 * dependencies no line gives takes them from a line of arrows, or else
 * depends on the stage before it.
 */
export function parseGeneralPlan(text: string): GeneralPlan {
  const lines = text.split('\n')
  const title = lines.find(l => /^#\s/.test(l))
  const arrows = arrowDeps(lines)
  const stages: PlannedStage[] = []
  let level = 0
  let deps: string[] | undefined
  const close = () => {
    const stage = stages.at(-1)
    if (level === 0 || stage === undefined) return
    const before = stages.at(-2)
    stage.deps = deps ?? arrows.get(stage.id) ?? (before === undefined ? [] : [before.id])
  }
  lines.forEach((l, i) => {
    const heading = STAGE_HEADING.exec(l)
    if (heading !== null) {
      close()
      level = (heading[1] ?? '').length
      deps = undefined
      const name = heading[3]
      stages.push({ id: stageNumber(heading[2] ?? ''), ...(name === undefined ? {} : { name }), title: plain(heading[4] ?? ''), line: i + 1, deps: [] })
      return
    }
    const other = /^(#+)\s/.exec(l)
    if (other !== null && (other[1] ?? '').length <= level) {
      close()
      level = 0
      deps = undefined
      return
    }
    const stage = stages.at(-1)
    if (level === 0 || stage === undefined) return
    const status = STATUS_LINE.exec(l)
    if (status !== null && stage.status === undefined) stage.status = parseStatus(status[1] ?? '')
    const d = DEPS_LINE.exec(l)
    if (d !== null && deps === undefined) deps = parseDeps(d[1] ?? '').ids
  })
  close()
  return { ...(title === undefined ? {} : { title: plain(title.replace(/^#\s+/, '')) }), stages }
}
