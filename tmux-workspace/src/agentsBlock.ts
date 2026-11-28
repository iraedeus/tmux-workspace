// The agents-map block: the works planned in the repository's `.agents`, their
// stages and the subtasks of one stage, with their states. Redrawn when a plan,
// the branch or a commit changes, or the pane is resized.
//
//   agentsBlock.ts --cwd <a folder of the repository> [--pane <agent pane>] [--float] [--json]
//
// Docked, ↑↓ (k j) walk the graph the cursor is in, → (l, Tab) goes into the
// subtasks of the stage and ← (h) back to the stages; floating (`--float`, both
// graphs across), ←→ (h l) walk the subtasks and ↑↓ the stages. enter opens
// the plan at the node in $EDITOR in a tmux popup, s the spec of the
// subtask's layer, f floats or docks the block, w lists the works to pin one,
// q quits.

import { execFileSync, spawn } from 'node:child_process'
import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'

import { chooseWork } from './agents/current.ts'
import { docked, enterTasks, floating, leaveTasks, moveCursor, moveStage, moveTask, picked, picker, shownStage, taskGraph } from './agents/panel.ts'
import type { Cursor } from './agents/panel.ts'
import { loadWorks } from './agents/works.ts'
import type { Work } from './agents/works.ts'
import { shellQuote } from './workspace.ts'

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i < 0 ? undefined : process.argv[i + 1]
}

function quiet(cmd: string, args: string[]): string {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return ''
  }
}

/** The repository's top folder, or the folder itself outside git. */
function rootOf(cwd: string): string {
  return quiet('git', ['-C', cwd, 'rev-parse', '--show-toplevel']) || cwd
}

const cwd = arg('cwd') ?? process.cwd()
const root = rootOf(cwd)

if (process.argv.includes('--json')) {
  process.stdout.write(`${JSON.stringify(loadWorks(root), null, 2)}\n`)
  process.exit(0)
}

/** The agent's pane: the workspace keeps the pinned work there. */
const pane = arg('pane') ?? ''
const self = process.env.TMUX_PANE ?? ''
/** Where the pin is kept: on the agent's pane. */
const PIN = '@agents-map-work'
const isFloat = process.argv.includes('--float')

let works: Work[] = []
let work: Work | undefined
let pinned = ''
/** The work the agent's adapter handed over: `--set work=<folder>`. */
let followed = ''
let cursor: Cursor | undefined
let message: string | undefined
let seen = ''
/** The row of the list of works, while it is open. */
let picking: number | undefined

function gitPath(name: string): string {
  const p = quiet('git', ['-C', root, 'rev-parse', '--git-path', name])
  return p === '' ? '' : isAbsolute(p) ? p : join(root, p)
}

const headFile = gitPath('HEAD')

/** The pane options the block follows: the pin, and the work the agent's adapter handed over. */
function paneOptions(): Record<string, string> {
  if (pane === '') return {}
  const out: Record<string, string> = {}
  for (const line of quiet('tmux', ['show-options', '-p', '-t', pane]).split('\n')) {
    const m = /^(@[\w-]+) "?(.*?)"?$/.exec(line)
    if (m?.[1] !== undefined) out[m[1]] = m[2] ?? ''
  }
  return out
}

/** A folder as git names it: through its links. */
function real(path: string): string {
  try {
    return path === '' ? '' : realpathSync(path)
  } catch {
    return path
  }
}

function mtime(path: string): number {
  try {
    return statSync(path).mtimeMs
  } catch {
    return 0
  }
}

function list(dir: string): string[] {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

/** The files whose change means a redraw: plans, folders that gain stages, the branch and its commit. */
function watched(): string[] {
  const agents = join(root, '.agents')
  const files = [agents, join(root, 'general-plan.md'), headFile]
  for (const w of list(agents)) {
    const dir = join(agents, w)
    files.push(dir, join(dir, 'plan.md'), join(dir, 'general-plan.md'))
    for (const s of list(dir)) if (/^\d{2}-/.test(s)) files.push(join(dir, s, 'plan.md'), join(dir, s, 'specs'))
  }
  const head = (() => {
    try {
      return readFileSync(headFile, 'utf8').trim()
    } catch {
      return ''
    }
  })()
  if (head.startsWith('ref: ')) files.push(gitPath(head.slice(5)))
  return files
}

/** When a work's plans last changed. */
function changed(w: Work): number {
  return Math.max(0, ...[w.generalPlan ?? '', ...w.stages.map(s => s.plan ?? '')].filter(p => p !== '').map(mtime))
}

function reload(): void {
  works = loadWorks(root)
  const before = work?.dir
  // symbolic-ref names the branch before its first commit too.
  const branch = quiet('git', ['-C', root, 'symbolic-ref', '--short', '-q', 'HEAD'])
  work = chooseWork(works, { pinned, agent: followed, ...(branch === '' ? {} : { branch }), changed })
  if (work?.dir !== before) cursor = undefined
}

function draw(): void {
  const columns = process.stdout.columns ?? 44
  const rows = process.stdout.rows ?? 20
  const view = { works, ...(work === undefined ? {} : { work }), pinned: pinned !== '' && work?.dir === pinned, ...(cursor === undefined ? {} : { cursor }), ...(message === undefined ? {} : { message }) }
  const canvas =
    picking !== undefined ? picker(works, work?.dir ?? '', pinned, picking, columns, rows) : isFloat ? floating(view, columns, rows) : docked(view, columns, rows)
  process.stdout.write(`\x1b[H${canvas.lines(true).map(l => `${l}\x1b[K`).join('\r\n')}\x1b[J`)
}

function tick(force = false): void {
  const options = paneOptions()
  pinned = real(options[PIN] ?? '')
  followed = real(options['@ws-var-work'] ?? '')
  const stamp = [pinned, followed, ...watched().map(f => `${f}:${mtime(f)}`)].join('\n')
  if (stamp === seen && !force) return
  seen = stamp
  reload()
  draw()
}

/** Opens `file` at `line` in the person's editor, in a tmux popup over the block. */
function edit(file: string, line: number): void {
  const editor = process.env.VISUAL || process.env.EDITOR || 'vi'
  const command = `${editor} +${line} ${shellQuote(file)}`
  const child = spawn('tmux', ['display-popup', '-E', '-w', '90%', '-h', '90%', ...(self === '' ? [] : ['-t', self]), '-d', dirname(file), '-T', ' plan ', command], {
    stdio: 'ignore',
    detached: true,
  })
  child.on('error', () => undefined)
  child.unref()
}

/** The plan of what the cursor is on, at its line: a subtask in its stage's plan, a stage in the general plan. */
function openPlan(): void {
  if (work === undefined) return
  const stage = shownStage(work, cursor)
  if (stage === undefined) return
  const task = stage.subtasks.find(t => t.id === cursor?.task)
  if (task !== undefined && stage.plan !== undefined) return edit(stage.plan, task.line)
  if (work.generalPlan !== undefined && stage.line !== undefined) return edit(work.generalPlan, stage.line)
  if (stage.plan !== undefined) return edit(stage.plan, 1)
  message = 'У этапа нет плана.'
}

/** The spec of the subtask's layer, at the subtask's heading. */
function openSpec(): void {
  if (work === undefined) return
  const stage = shownStage(work, cursor)
  const id = cursor?.task
  if (stage?.plan === undefined || id === undefined) {
    message = 'Спека есть только у подзадачи.'
    return
  }
  const layer = taskGraph(stage).nodes.find(n => n.id === id)?.layer
  const file = join(dirname(stage.plan), 'specs', `layer-${layer ?? 1}.md`)
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    message = `Спеки слоя ${layer ?? 1} нет.`
    return
  }
  const lines = text.split('\n')
  const word = new RegExp(`(^|[^\\w])${id}([^\\w]|$)`)
  const at = lines.findIndex(l => /^#/.test(l) && word.test(l))
  edit(file, (at < 0 ? Math.max(0, lines.findIndex(l => word.test(l))) : at) + 1)
}

/** Floats the block, or docks it: the workspace restarts it in its other view. */
function toggleFloat(): void {
  const cli = quiet('tmux', ['show-options', '-g', '-v', '-q', '@ws-cli'])
  if (cli === '' || self === '') {
    message = 'Окно открывается из tmux-workspace.'
    return
  }
  const child = spawn(cli, ['--quiet', 'toggle-float', '--pane', self], { stdio: 'ignore', detached: true })
  child.on('error', () => undefined)
  child.unref()
}

/** Pins the work picked from the list on the agent's pane, or unpins it. */
function pin(index: number): void {
  const dir = picked(works, index, pinned)
  if (pane === '') {
    message = 'Работу закрепляет блок рядом с агентом.'
    return
  }
  quiet('tmux', dir === '' ? ['set-option', '-p', '-u', '-t', pane, PIN] : ['set-option', '-p', '-t', pane, PIN, dir])
  tick(true)
}

function onPickerKey(key: string): void {
  const at = picking ?? 0
  if (key === '\x1b' || key === 'w' || key === 'q') picking = undefined
  else if (key === '\x1b[A' || key === 'k') picking = Math.max(0, at - 1)
  else if (key === '\x1b[B' || key === 'j') picking = Math.min(works.length - 1, at + 1)
  else if (key === '\r') {
    picking = undefined
    pin(at)
  }
  draw()
}

const UP = ['\x1b[A', 'k']
const DOWN = ['\x1b[B', 'j']
const LEFT = ['\x1b[D', 'h']
const RIGHT = ['\x1b[C', 'l']

function onKey(key: string): void {
  if (key === '\x03') process.exit(0)
  if (picking !== undefined) return onPickerKey(key)
  message = undefined
  if (key === 'q') process.exit(0)
  if (work !== undefined && isFloat) {
    if (UP.includes(key)) cursor = moveStage(work, cursor, -1)
    else if (DOWN.includes(key)) cursor = moveStage(work, cursor, 1)
    else if (LEFT.includes(key)) cursor = moveTask(work, cursor, -1)
    else if (RIGHT.includes(key)) cursor = moveTask(work, cursor, 1)
  } else if (work !== undefined && UP.includes(key)) cursor = moveCursor(work, cursor, -1)
  else if (work !== undefined && DOWN.includes(key)) cursor = moveCursor(work, cursor, 1)
  else if (work !== undefined && (RIGHT.includes(key) || key === '\t')) cursor = enterTasks(work, cursor)
  else if (work !== undefined && LEFT.includes(key)) cursor = leaveTasks(work, cursor)
  if (key === 'w') picking = Math.max(0, works.findIndex(w => w.dir === work?.dir))
  else if (key === '\r') openPlan()
  else if (key === 's') openSpec()
  else if (key === 'f') toggleFloat()
  else if (key === 'r') return tick(true)
  draw()
}

process.stdout.write('\x1b[?1049h\x1b[?25l')
process.on('exit', () => process.stdout.write('\x1b[?25h\x1b[?1049l'))
process.stdin.setRawMode?.(true)
process.stdin.setEncoding('utf8')
/** The keys in a chunk of input: arrows are `ESC [ x`, Esc alone is `ESC`. */
function keys(chunk: string): string[] {
  return chunk.match(/\x1b\[[0-9;]*[A-Za-z~]|\x1bO[A-Za-z]|\x1b|[^\x1b]/gu) ?? []
}

process.stdin.on('data', (chunk: string) => {
  for (const key of keys(chunk)) onKey(key.replace(/^\x1bO/, '\x1b['))
})
process.stdout.on('resize', draw)
setInterval(tick, 700)
tick(true)
