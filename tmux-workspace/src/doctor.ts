// `tmux-workspace doctor`: what works and what does not, and what to do about
// each. gatherFacts reads the machine (tmux, Node, the server, the config, the
// plugins, the agents' hooks and hook logs); diagnose, pure, makes the lines.

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { ourCommands as agyCommands } from '../adapters/antigravity/antigravity.ts'
import { hooksPath as agyHooksPath, readHooks as readAgyHooks } from '../adapters/antigravity/install.ts'
import { ourCommands as codexCommands } from '../adapters/codex/codex.ts'
import { hooksPath as codexHooksPath, readHooks as readCodexHooks } from '../adapters/codex/install.ts'
import { stateDirOf } from '../adapters/lib/hookIo.ts'
import { CLAUDE_PLUGIN, ROOT } from './config.ts'
import { loadConfig } from './load.ts'
import { isSupported } from './workspace.ts'
import type { Tmux } from './workspace.ts'

export type Mark = 'ok' | 'warn' | 'fail'

/** One line of the report: how it stands, what, and what to do when it is not ok. */
export type Line = { mark: Mark; text: string; fix?: string }

/** An agent's adapter as found: is the agent there, our hooks' commands, its hook log's lines. */
export type AgentFacts = { present: boolean; hooksPath: string; hooks: string[]; log: string[] }

export type Facts = {
  version: string
  /** This copy's command, and its adapters' hooks. */
  cli: string
  codexHook: string
  agyHook: string
  /** `tmux -V`, or null when there is no tmux. */
  tmux: string | null
  node: string
  /** The tmux server this runs against and the command bound on it ('' unbound); null with no server. */
  server: { socket: string; boundCli: string } | null
  config: { path: string; blocks: string[]; warnings: string[] } | { error: string }
  plugins: { name: string; version?: string; source: string; root: string }[]
  /** Claude Code on PATH, and the tmux-workspace plugin's version when installed. */
  /** `installed`: the version Claude Code has, `id` the plugin as it has it (`tmux-workspace@<marketplace>`). */
  claude: { onPath: boolean; installed?: string; id?: string }
  codex: AgentFacts
  agy: AgentFacts
}

/** tmux-workspace's version: its Claude Code plugin's, the one place it is kept. */
export function version(): string {
  try {
    return String((JSON.parse(readFileSync(join(ROOT, '.claude-plugin', 'plugin.json'), 'utf8')) as { version?: unknown }).version ?? '?')
  } catch {
    return '?'
  }
}

function quiet(cmd: string, args: string[], env: NodeJS.ProcessEnv): string | null {
  try {
    return execFileSync(cmd, args, { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return null
  }
}

const onPath = (name: string, env: NodeJS.ProcessEnv) => (quiet('sh', ['-c', `command -v ${name}`], env) ?? '') !== ''

function lines(path: string): string[] {
  try {
    return readFileSync(path, 'utf8').split('\n').filter(l => l.trim() !== '')
  } catch {
    return []
  }
}

function agent(env: NodeJS.ProcessEnv, name: string, home: string, hooksPath: string, read: (p: string) => object, commands: (f: never) => string[]): AgentFacts {
  let hooks: string[] = []
  try {
    hooks = commands(read(hooksPath) as never)
  } catch {
    // A hooks file it cannot read: as good as none, for this report.
  }
  return { present: onPath(name, env) || existsSync(home), hooksPath, hooks, log: lines(join(stateDirOf(env, name === 'agy' ? 'antigravity' : name), 'hook.log')) }
}

/** What doctor looks at, read from the machine; `t` talks to the tmux server. */
export function gatherFacts(env: NodeJS.ProcessEnv, t: Tmux): Facts {
  const home = env.HOME || homedir()
  let server: Facts['server'] = null
  try {
    const socket = t(['display-message', '-p', '#{socket_path}']).trim()
    let boundCli = ''
    try {
      boundCli = t(['show-options', '-g', '-v', '-q', '@ws-cli']).trim()
    } catch {
      // Not bound.
    }
    if (socket !== '') server = { socket, boundCli }
  } catch {
    // No server.
  }
  let config: Facts['config']
  let plugins: Facts['plugins'] = []
  try {
    const loaded = loadConfig(env)
    config = { path: loaded.path, blocks: loaded.config.blocks.map(b => b.name), warnings: loaded.warnings }
    plugins = loaded.plugins.map(f => ({ name: f.plugin.name, ...(f.plugin.version === undefined ? {} : { version: f.plugin.version }), source: f.source, root: f.plugin.root }))
  } catch (err) {
    config = { error: err instanceof Error ? err.message : String(err) }
  }
  let installed: string | undefined
  let id: string | undefined
  try {
    const doc = JSON.parse(readFileSync(join(home, '.claude', 'plugins', 'installed_plugins.json'), 'utf8')) as { plugins?: Record<string, { version?: string }[]> }
    // From whichever marketplace it came: the one this repository is, a fork's, an older name.
    const found = Object.entries(doc.plugins ?? {}).find(([key]) => key.startsWith('tmux-workspace@'))
    installed = found?.[1]?.[0]?.version
    if (installed !== undefined) id = found?.[0]
  } catch {
    // Not installed in Claude Code.
  }
  return {
    version: version(),
    cli: join(ROOT, 'cli', 'tmux-workspace'),
    codexHook: join(ROOT, 'adapters', 'codex', 'hook'),
    agyHook: join(ROOT, 'adapters', 'antigravity', 'hook'),
    tmux: quiet('tmux', ['-V'], env),
    node: process.versions.node,
    server,
    config,
    plugins,
    claude: { onPath: onPath('claude', env), ...(installed === undefined ? {} : { installed }), ...(id === undefined ? {} : { id }) },
    codex: agent(env, 'codex', env.CODEX_HOME || join(home, '.codex'), codexHooksPath(env), readCodexHooks, codexCommands as (f: never) => string[]),
    agy: agent(env, 'agy', join(home, '.gemini'), agyHooksPath(env), readAgyHooks, agyCommands as (f: never) => string[]),
  }
}

/** The program a hook command runs: its first word, unquoted. */
function program(command: string): string {
  const m = /^'((?:[^']|'\\'')*)'|^(\S+)/.exec(command.trim())
  return (m?.[1]?.replaceAll(`'\\''`, "'") ?? m?.[2] ?? '').trim()
}

/** Node 22.6 runs TypeScript with --experimental-strip-types. */
function isNodeOk(v: string): boolean {
  const [major = 0, minor = 0] = v.split('.').map(Number)
  return major > 22 || (major === 22 && minor >= 6)
}

/** A hook log's line: when, which call, what it found and did, and any error. */
function parseLog(line: string): { at: string; event: string; pane: string; error?: string } {
  const m = /^(\S+) (\S+)(?: \S+)? pane (\S+) by \S+ -> .*?\d+ms(?: error: (.*))?$/.exec(line)
  return m === null ? { at: '', event: '', pane: '' } : { at: m[1] ?? '', event: m[2] ?? '', pane: m[3] ?? '', ...(m[4] === undefined ? {} : { error: m[4] }) }
}

/** An agent's adapter: installed, from this copy, and its hooks run and find the pane. */
function agentLine(label: string, adapter: string, a: AgentFacts, hook: string, trust: string, first = ''): Line | undefined {
  if (!a.present && a.hooks.length === 0) return undefined
  const install = `tmux-workspace adapter install ${adapter}`
  if (a.hooks.length === 0) return { mark: 'warn', text: `${label}: the adapter is not installed`, fix: install }
  const others = a.hooks.map(program).filter(p => p !== hook)
  if (others.length > 0) return { mark: 'warn', text: `${label}: its hooks run ${[...new Set(others)].join(', ')}, not this copy's`, fix: `${install}${trust === '' ? '' : `, then ${trust}`}` }
  const calls = a.log.map(parseLog)
  const then = (rest: string) => [first, rest].filter(s => s !== '').join('; if that does not do it, ')
  if (calls.length === 0) return { mark: 'warn', text: `${label}: no hook has run yet (${a.hooksPath})`, fix: then(`start it in tmux${trust === '' ? '' : `; ${trust}`}`) }
  const starts = calls.filter(c => c.event === 'SessionStart')
  const start = starts.at(-1)
  if (start === undefined) {
    const seen = [...new Set(calls.map(c => c.event))].join(', ')
    return { mark: 'warn', text: `${label}: hooks ran (${seen}) but never SessionStart, so no pane was attached`, fix: then(trust === '' ? 'start it again in tmux' : trust) }
  }
  if (start.error !== undefined) return { mark: 'warn', text: `${label}: the last start failed: ${start.error}`, fix: 'start it again inside tmux' }
  if (start.pane === 'none') return { mark: 'warn', text: `${label}: the last start found no tmux pane`, fix: 'start it inside tmux' }
  return { mark: 'ok', text: `${label}: hooks run; the last start attached ${start.pane} (${start.at})` }
}

export function diagnose(f: Facts): Line[] {
  const out: Line[] = []
  if (f.tmux === null) out.push({ mark: 'fail', text: 'tmux: not found', fix: 'install tmux 3.8 or newer' })
  else if (!isSupported(f.tmux)) out.push({ mark: 'fail', text: `${f.tmux}: the workspace needs 3.8 or newer`, fix: 'install tmux 3.8 or newer, then restart the tmux server' })
  else out.push({ mark: 'ok', text: f.tmux })
  if (isNodeOk(f.node)) out.push({ mark: 'ok', text: `Node ${f.node}` })
  else out.push({ mark: 'fail', text: `Node ${f.node}: tmux-workspace needs 22.6 or newer`, fix: 'install Node.js 22.6 or newer' })

  if (f.server === null) out.push({ mark: 'warn', text: 'no tmux server to look at', fix: 'run doctor inside tmux to check the binding too' })
  else if (f.server.boundCli === '') out.push({ mark: 'warn', text: `the workspace is not bound on ${f.server.socket}`, fix: 'tmux-workspace bind (an agent with its adapter binds it as it starts)' })
  else if (f.server.boundCli !== f.cli) out.push({ mark: 'warn', text: `bound on ${f.server.socket} from another copy: ${f.server.boundCli}`, fix: 'tmux-workspace bind, to bind this one' })
  else out.push({ mark: 'ok', text: `bound on ${f.server.socket}` })

  if ('error' in f.config) out.push({ mark: 'fail', text: `config: ${f.config.error}`, fix: 'tmux-workspace check, and fix what it names' })
  else {
    out.push({ mark: 'ok', text: `config ${f.config.path}: ${f.config.blocks.length === 0 ? 'no blocks' : f.config.blocks.join(', ')}` })
    for (const w of f.config.warnings) out.push({ mark: 'warn', text: `left out: ${w}` })
  }
  if (f.plugins.length === 0) out.push({ mark: 'warn', text: 'no plugins: no block comes with tmux-workspace', fix: 'tmux-workspace plugin add <folder>, or install one in Claude Code' })
  for (const p of f.plugins) out.push({ mark: 'ok', text: `plugin ${p.name}${p.version === undefined ? '' : ` ${p.version}`} (${p.source}): ${p.root}` })

  if (f.claude.installed !== undefined && f.claude.installed !== f.version) {
    out.push({ mark: 'warn', text: `Claude Code: tmux-workspace ${f.claude.installed} installed, this copy is ${f.version}`, fix: `/plugin update ${f.claude.id ?? CLAUDE_PLUGIN}, at a Claude Code prompt` })
  } else if (f.claude.installed !== undefined) out.push({ mark: 'ok', text: `Claude Code: tmux-workspace ${f.claude.installed} installed` })
  else if (f.claude.onPath) out.push({ mark: 'warn', text: 'Claude Code: the tmux-workspace plugin is not installed', fix: `/plugin install ${CLAUDE_PLUGIN}, at a Claude Code prompt` })
  const codex = agentLine(
    'Codex',
    'codex',
    f.codex,
    f.codexHook,
    'in Codex, /hooks and trust them; if /hooks does not list them, codex app-server daemon restart (it ends the open sessions)',
    'send Codex a message: it starts its session, and runs SessionStart, with the first one, not when its window opens',
  )
  if (codex !== undefined) out.push(codex)
  const agy = agentLine('Antigravity', 'antigravity', f.agy, f.agyHook, 'agy lists them with /hooks')
  if (agy !== undefined) out.push(agy)
  return out
}

const GLYPH: Record<Mark, string> = { ok: '✓', warn: '!', fail: '✗' }

/** The report as text, a line each and its fix under it; failed when a line is ✗. */
export function renderDoctor(report: readonly Line[]): { text: string; failed: boolean } {
  const text = report.map(l => `${GLYPH[l.mark]} ${l.text}${l.fix === undefined ? '' : `\n    ${l.fix}`}`).join('\n')
  return { text, failed: report.some(l => l.mark === 'fail') }
}
