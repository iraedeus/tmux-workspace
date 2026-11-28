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
