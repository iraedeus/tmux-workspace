// The plan block: the agent's plan as a checklist, redrawn when the plan file
// changes or the pane is resized; q closes. The file is the one the mod hands
// the workspace (@ws-var-plan on Claude Code's pane), followed as it changes.
//
//   planBlock.ts --pane <claude pane> [--plan <plan.json>]

import { execFileSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'

import { renderPlan } from './planView.ts'
import type { PlanItem } from './planView.ts'

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i < 0 ? undefined : process.argv[i + 1]
}

const pane = arg('pane') ?? ''
let planFile = arg('plan') ?? ''
let seen = ''

function handedFile(): string {
  try {
    return execFileSync('tmux', ['show-options', '-p', '-qv', '-t', pane, '@ws-var-plan'], { encoding: 'utf8' }).trim()
  } catch {
    return ''
  }
}

function load(): PlanItem[] {
  try {
    const parsed = JSON.parse(readFileSync(planFile, 'utf8')) as { items?: PlanItem[] }
    return Array.isArray(parsed.items) ? parsed.items : []
  } catch {
    return []
  }
}

function draw(): void {
  const columns = process.stdout.columns ?? 40
  const rows = process.stdout.rows ?? 10
  const lines = renderPlan(load(), columns, rows)
  process.stdout.write(`\x1b[H${lines.map(l => `${l}\x1b[K`).join('\r\n')}\x1b[J`)
}

function tick(): void {
  const handed = handedFile()
  if (handed !== '' && handed !== planFile) planFile = handed
  let stamp = planFile
  try {
    stamp += String(statSync(planFile).mtimeMs)
  } catch {
    // No plan yet.
  }
  if (stamp !== seen) {
    seen = stamp
    draw()
  }
}

process.stdout.write('\x1b[?1049h\x1b[?25l')
process.on('exit', () => process.stdout.write('\x1b[?25h\x1b[?1049l'))
process.stdin.setRawMode?.(true)
process.stdin.setEncoding('utf8')
process.stdin.on('data', (key: string) => {
  if (key === 'q' || key === '\x03') process.exit(0)
})
process.stdout.on('resize', draw)
setInterval(tick, 500)
tick()
draw()
