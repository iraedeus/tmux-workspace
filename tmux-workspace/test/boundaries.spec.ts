// Who may import whom, read from the imports themselves: the core (src/)
// knows no adapter; an adapter takes from the core only `run` and the shared
// modules (kit.ts, tmux.ts); Claude Code's mod takes nothing of the core, it
// runs the command. The entry point (cli/) is where the two meet.

import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { test } from 'node:test'

import { ROOT } from '../src/config.ts'

/** What an adapter may take from the core: a module, and the names from it (none listed: any). */
const ADAPTER_MAY_USE: Readonly<Record<string, readonly string[] | undefined>> = {
  'src/cli.ts': ['run'],
  'src/kit.ts': undefined,
  'src/tmux.ts': undefined,
}

/**
 * The breaches there are while stage 03 moves things apart: each step strikes
 * out the ones it mends, and none is left at its end. A breach not listed
 * fails, and so does one listed that is gone.
 */
const KNOWN: readonly string[] = [
  'adapters/antigravity/antigravity.ts takes shellQuote from src/workspace.ts',
  'adapters/antigravity/hook.ts takes Tmux from src/workspace.ts',
  'adapters/antigravity/hook.ts takes detachAfter from src/detachAfter.ts',
  'adapters/antigravity/hook.ts takes runner from src/cli.ts',
  'adapters/antigravity/install.ts takes ROOT from src/config.ts',
  'adapters/antigravity/install.ts takes WorkspaceError from src/workspace.ts',
  'adapters/codex/codex.ts takes shellQuote from src/workspace.ts',
  'adapters/codex/hook.ts takes Tmux from src/workspace.ts',
  'adapters/codex/hook.ts takes runner from src/cli.ts',
  'adapters/codex/install.ts takes ROOT from src/config.ts',
  'adapters/codex/install.ts takes WorkspaceError from src/workspace.ts',
  'src/cli.ts imports adapters/antigravity/install.ts',
  'src/cli.ts imports adapters/codex/install.ts',
  'src/doctor.ts imports adapters/antigravity/antigravity.ts',
  'src/doctor.ts imports adapters/antigravity/install.ts',
  'src/doctor.ts imports adapters/codex/codex.ts',
  'src/doctor.ts imports adapters/codex/install.ts',
  'src/doctor.ts imports adapters/lib/hookIo.ts',
  'src/setup.ts imports adapters/antigravity/antigravity.ts',
  'src/setup.ts imports adapters/antigravity/install.ts',
  'src/setup.ts imports adapters/codex/codex.ts',
  'src/setup.ts imports adapters/codex/install.ts',
]

/** The .ts files under `dir`, as paths from ROOT. */
function sources(dir: string): string[] {
  const out: string[] = []
  const walk = (d: string): void => {
    let names: string[] = []
    try {
      names = readdirSync(d)
    } catch {
      return
    }
    for (const n of names) {
      const p = join(d, n)
      if (statSync(p).isDirectory()) walk(p)
      else if (n.endsWith('.ts')) out.push(relative(ROOT, p))
    }
  }
  walk(join(ROOT, dir))
  return out
}

/** A file's imports of other files: the file, as a path from ROOT, and the names it takes. */
function importsOf(file: string, text = readFileSync(join(ROOT, file), 'utf8')): { from: string; names: string[] }[] {
  const out: { from: string; names: string[] }[] = []
  const re = /^\s*(?:import|export)\s+(?:type\s+)?([\s\S]*?)\s*from\s+'([^']+)'|import\(\s*'([^']+)'\s*\)/gm
  for (const m of text.matchAll(re)) {
    const spec = m[2] ?? m[3] ?? ''
    if (!spec.startsWith('.')) continue
    const names = [...(m[1] ?? '').replace(/^[^{]*\{|\}[^}]*$/g, '').split(',')]
      .map(n => n.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0] ?? '')
      .filter(n => n !== '' && n !== '*')
    out.push({ from: relative(ROOT, resolve(dirname(join(ROOT, file)), spec)), names })
  }
  return out
}

function breaches(): string[] {
  const out: string[] = []
  for (const file of sources('src')) {
    for (const i of importsOf(file)) if (i.from.startsWith('adapters/')) out.push(`${file} imports ${i.from}`)
  }
  for (const file of sources('adapters')) {
    const isMod = file.startsWith('adapters/claude-code/') && !file.endsWith('/adapter.ts')
    for (const i of importsOf(file)) {
      if (!i.from.startsWith('src/')) continue
      if (isMod) {
        out.push(`${file} imports ${i.from}`)
        continue
      }
      if (!(i.from in ADAPTER_MAY_USE)) {
        for (const n of i.names) out.push(`${file} takes ${n} from ${i.from}`)
        continue
      }
      const may = ADAPTER_MAY_USE[i.from]
      if (may !== undefined) for (const n of i.names) if (!may.includes(n)) out.push(`${file} takes ${n} from ${i.from}`)
    }
  }
  return out.sort()
}

test('the core imports no adapter; an adapter takes from the core only run, kit.ts and tmux.ts', () => {
  assert.deepEqual(breaches(), [...KNOWN].sort())
})

test('the import reader sees named, type, renamed, multiline and dynamic imports', () => {
  const text = [
    "import { spawn } from 'node:child_process'",
    "import { run, runner as r } from '../../src/cli.ts'",
    "import type { Tmux } from '../../src/workspace.ts'",
    'import {',
    '  a,',
    '  type B,',
    "} from '../lib/hookIo.ts'",
    "export { c } from './codex.ts'",
    "const m = await import('../../src/kit.ts')",
  ].join('\n')
  assert.deepEqual(importsOf('adapters/codex/hook.ts', text), [
    { from: 'src/cli.ts', names: ['run', 'runner'] },
    { from: 'src/workspace.ts', names: ['Tmux'] },
    { from: 'adapters/lib/hookIo.ts', names: ['a', 'B'] },
    { from: 'adapters/codex/codex.ts', names: ['c'] },
    { from: 'src/kit.ts', names: [] },
  ])
  assert.ok(sources('adapters').includes('adapters/codex/hook.ts'))
  assert.ok(sources('src').includes('src/cli.ts'))
})
