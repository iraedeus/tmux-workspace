// `tmux-workspace setup`: the command on PATH, the bind line in tmux's config,
// the adapters of the agents found, each only when the person says yes. What
// it changes it writes down first (setup.json: each file as it was and as it
// made it), so `setup --undo` puts back exactly that: a file nobody changed
// since goes back byte for byte; one changed since loses only setup's part.

import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

import { removeHooks as removeAgyHooks } from '../adapters/antigravity/antigravity.ts'
import { hooksPath as agyHooksPath, installAntigravity, readHooks as readAgyHooks } from '../adapters/antigravity/install.ts'
import { removeHooks as removeCodexHooks } from '../adapters/codex/codex.ts'
import { hooksPath as codexHooksPath, installCodex, readHooks as readCodexHooks } from '../adapters/codex/install.ts'
import { ROOT, stateDir } from './config.ts'
import { diagnose, gatherFacts, renderDoctor } from './doctor.ts'
import { unbind } from './workspace.ts'
import type { Tmux } from './workspace.ts'

export const SETUP_VERSION = 1

/** How setup talks to the person: a question answered yes or no, and what it tells. */
export type SetupIo = { ask: (question: string) => Promise<boolean>; say: (text: string) => void }

/** A change setup made: the link it put, or a file as it was (null: not there) and as setup left it. */
type Change = { kind: 'link'; path: string; target: string } | { kind: 'file'; what: 'tmux.conf' | 'codex' | 'antigravity'; path: string; before: string | null; after: string }

type Record_ = { version: number; changes: Change[] }

const CLI = join(ROOT, 'cli', 'tmux-workspace')

function recordPath(env: NodeJS.ProcessEnv): string {
  return join(stateDir(env), 'setup.json')
}

function readRecord(env: NodeJS.ProcessEnv): Record_ {
  try {
    const doc = JSON.parse(readFileSync(recordPath(env), 'utf8')) as Record_
    return Array.isArray(doc.changes) ? doc : { version: SETUP_VERSION, changes: [] }
  } catch {
    return { version: SETUP_VERSION, changes: [] }
  }
}

function writeRecord(env: NodeJS.ProcessEnv, r: Record_): void {
  const path = recordPath(env)
  if (r.changes.length === 0) {
    rmSync(path, { force: true })
    return
  }
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, `${JSON.stringify(r, null, 2)}\n`)
  renameSync(tmp, path)
}

function read(path: string): string | null {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

/** Where the command's link goes: $PREFIX/bin, else ~/.local/bin. */
export function linkPath(env: NodeJS.ProcessEnv): string {
  return join(env.PREFIX ? join(env.PREFIX, 'bin') : join(env.HOME || homedir(), '.local', 'bin'), 'tmux-workspace')
}

/** The tmux config to add the line to: the one tmux reads, ~/.tmux.conf first; else the XDG one, made. */
export function tmuxConfPath(env: NodeJS.ProcessEnv): string {
  const home = env.HOME || homedir()
  const classic = join(home, '.tmux.conf')
  const xdg = join(env.XDG_CONFIG_HOME || join(home, '.config'), 'tmux', 'tmux.conf')
  if (existsSync(classic)) return classic
  return xdg
}

const BIND_LINE = `run-shell "${CLI} bind"`
const BIND_BLOCK = `# tmux-workspace: the workspace's keys and look from the start of tmux\n${BIND_LINE}\n`

function onPath(name: string, env: NodeJS.ProcessEnv): boolean {
  return (env.PATH ?? '').split(':').some(d => d !== '' && existsSync(join(d, name)))
}

/** Writes `text` to `path` and keeps the change in the record, the file as it was first. */
function change(env: NodeJS.ProcessEnv, what: Extract<Change, { kind: 'file' }>['what'], path: string, write: () => void): void {
  const before = read(path)
  write()
  const r = readRecord(env)
  const kept = r.changes.find(c => c.kind === 'file' && c.path === path)
  const after = read(path) ?? ''
  // A second change to a file keeps it as it was before the first.
  const entry: Change = { kind: 'file', what, path, before: kept?.kind === 'file' ? kept.before : before, after }
  writeRecord(env, { version: SETUP_VERSION, changes: [...r.changes.filter(c => !(c.kind === 'file' && c.path === path)), entry] })
}

/** setup: asks, and does what the person says yes to; then tells how to add plugins, and what doctor finds. */
export async function setup(env: NodeJS.ProcessEnv, io: SetupIo, t: Tmux): Promise<void> {
  const link = linkPath(env)
  let isLinked = false
  try {
    const st = lstatSync(link)
    if (!st.isSymbolicLink()) io.say(`${link} is a file of its own: left alone; put ${dirname(CLI)} on PATH instead`)
    else if (readlinkSync(link) === CLI) isLinked = true
    else if (await io.ask(`${link} points at ${readlinkSync(link)}: point it at this copy, ${CLI}?`)) {
      const was = readlinkSync(link)
      rmSync(link)
      symlinkSync(CLI, link)
      io.say(`${link} -> ${CLI} (was ${was})`)
      isLinked = true
    }
  } catch {
    if (await io.ask(`Put the command on PATH: a link ${link} -> ${CLI}?`)) {
      mkdirSync(dirname(link), { recursive: true })
      symlinkSync(CLI, link)
      const r = readRecord(env)
      writeRecord(env, { version: SETUP_VERSION, changes: [...r.changes, { kind: 'link', path: link, target: CLI }] })
      io.say(`${link} -> ${CLI}`)
      isLinked = true
    }
  }
  if (isLinked && !(env.PATH ?? '').split(':').includes(dirname(link))) io.say(`${dirname(link)} is not on PATH: add it in your shell's config`)

  const conf = tmuxConfPath(env)
  if (!(read(conf) ?? '').includes(BIND_LINE)) {
    if (await io.ask(`Bind the workspace whenever tmux starts: add \`${BIND_LINE}\` to ${conf}?`)) {
      change(env, 'tmux.conf', conf, () => {
        mkdirSync(dirname(conf), { recursive: true })
        const was = read(conf) ?? ''
        writeFileSync(conf, `${was}${was === '' || was.endsWith('\n') ? '' : '\n'}${BIND_BLOCK}`)
      })
      io.say(`added the bind line to ${conf}`)
    }
  }

  const home = env.HOME || homedir()
  const codexHook = join(ROOT, 'adapters', 'codex', 'hook')
  const codexPath = codexHooksPath(env)
  if ((onPath('codex', env) || existsSync(env.CODEX_HOME || join(home, '.codex'))) && !(read(codexPath) ?? '').includes(codexHook)) {
    if (await io.ask(`Codex is here: add the workspace's hooks to ${codexPath}?`)) {
      change(env, 'codex', codexPath, () => io.say(installCodex(env, codexHook)))
    }
  }
  const agyHook = join(ROOT, 'adapters', 'antigravity', 'hook')
  const agyPath = agyHooksPath(env)
  if ((onPath('agy', env) || existsSync(join(home, '.gemini'))) && !(read(agyPath) ?? '').includes(agyHook)) {
    if (await io.ask(`Antigravity (agy) is here: add the workspace's entry to ${agyPath}?`)) {
      change(env, 'antigravity', agyPath, () => io.say(installAntigravity(env, agyHook)))
    }
  }

  io.say('No block comes with tmux-workspace: add plugins with `tmux-workspace plugin add <folder>`, or install them in Claude Code.')
  io.say(renderDoctor(diagnose(gatherFacts(env, t))).text)
}

/** setup --undo: puts back what setup did, as its record says, and unbinds the server. */
export async function undoSetup(env: NodeJS.ProcessEnv, io: SetupIo, t: Tmux): Promise<void> {
  const r = readRecord(env)
  if (r.changes.length === 0) io.say('setup has changed nothing here: nothing to undo')
  for (const c of [...r.changes].reverse()) {
    if (c.kind === 'link') {
      try {
        if (lstatSync(c.path).isSymbolicLink() && readlinkSync(c.path) === c.target) rmSync(c.path)
        io.say(`took away ${c.path}`)
      } catch {
        // Gone already.
      }
      continue
    }
    const now = read(c.path)
    if (now === c.after) {
      if (c.before === null) rmSync(c.path, { force: true })
      else writeFileSync(c.path, c.before)
      io.say(`put back ${c.path} as it was`)
      continue
    }
    if (now === null) continue
    // Changed since setup: only its own part goes.
    if (c.what === 'tmux.conf') writeFileSync(c.path, now.replace(BIND_BLOCK, '').replace(`${BIND_LINE}\n`, ''))
    else if (c.what === 'codex') writeFileSync(c.path, `${JSON.stringify(removeCodexHooks(readCodexHooks(c.path)), null, 2)}\n`)
    else writeFileSync(c.path, `${JSON.stringify(removeAgyHooks(readAgyHooks(c.path)), null, 2)}\n`)
    io.say(`${c.path} changed since setup: took out only setup's part`)
  }
  writeRecord(env, { version: SETUP_VERSION, changes: [] })
  try {
    if (unbind(t)) io.say('unbound the workspace on the tmux server')
  } catch {
    // No server.
  }
}
