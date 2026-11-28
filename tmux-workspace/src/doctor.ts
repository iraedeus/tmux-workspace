// `tmux-workspace doctor`: what works and what does not, and what to do about
// each. gatherFacts reads the machine (tmux, Node, the server, the config, the
// plugins, and each adapter what it looks at); diagnose, pure, makes the
// lines, each adapter its own.

import { execFileSync } from 'node:child_process'

import { CLI, onPath, version } from './kit.ts'
import type { Adapter, DoctorLine } from './kit.ts'
import { loadConfig } from './load.ts'
import { isSupported } from './tmux.ts'
import type { Tmux } from './tmux.ts'

export type Facts = {
  version: string
  /** This copy's command. */
  cli: string
  /** `tmux -V`, or null when there is no tmux. */
  tmux: string | null
  node: string
  /** The tmux server this runs against and the command bound on it ('' unbound); null with no server. */
  server: { socket: string; boundCli: string } | null
  config: { path: string; blocks: string[]; warnings: string[] } | { error: string }
  plugins: { name: string; version?: string; source: string; root: string }[]
  /** What each adapter found, by its name (its doctor.gather's). */
  agents: Record<string, unknown>
  /** The version of each agent on PATH whose adapter says what it is checked with, by the adapter's name. */
  agentVersions: Record<string, string>
}

/** tmux's version line, or null when there is no tmux. */
function tmuxVersion(env: NodeJS.ProcessEnv): string | null {
  try {
    return execFileSync('tmux', ['-V'], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return null
  }
}

/** The version an agent's `--version` names (its first x.y.z), or null: none on PATH, no answer in 2 s. */
function agentVersion(command: string, env: NodeJS.ProcessEnv): string | null {
  if (!onPath(command, env)) return null
  try {
    const out = execFileSync(command, ['--version'], { env, encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] })
    return /\d+\.\d+\.\d+/.exec(out)?.[0] ?? null
  } catch {
    return null
  }
}

/** What doctor looks at, read from the machine; `t` talks to the tmux server. */
export function gatherFacts(env: NodeJS.ProcessEnv, t: Tmux, adapters: readonly Adapter[]): Facts {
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
  return {
    version: version(),
    cli: CLI,
    tmux: tmuxVersion(env),
    node: process.versions.node,
    server,
    config,
    plugins,
    agents: Object.fromEntries(adapters.map(a => [a.name, a.doctor.gather(env)])),
    agentVersions: Object.fromEntries(adapters.flatMap(a => {
      const v = a.testedWith === undefined ? null : agentVersion(a.command, env)
      return v === null ? [] : [[a.name, v]]
    })),
  }
}

/** A version's major.minor: what is checked with an agent holds for its patches. */
function minorOf(v: string): string {
  return v.split('.').slice(0, 2).join('.')
}

/** Node 22.6 runs TypeScript with --experimental-strip-types. */
function isNodeOk(v: string): boolean {
  const [major = 0, minor = 0] = v.split('.').map(Number)
  return major > 22 || (major === 22 && minor >= 6)
}

export function diagnose(f: Facts, adapters: readonly Adapter[]): DoctorLine[] {
  const out: DoctorLine[] = []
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

  for (const a of adapters) {
    if (a.name in f.agents) out.push(...a.doctor.lines(f.agents[a.name], { version: f.version, cli: f.cli }))
    const v = f.agentVersions[a.name]
    if (v !== undefined && a.testedWith !== undefined && minorOf(v) !== minorOf(a.testedWith)) {
      out.push({ mark: 'warn', text: `${a.label} ${v}: tmux-workspace is checked with ${a.testedWith}, and may not follow all it does` })
    }
  }
  return out
}

const GLYPH: Record<DoctorLine['mark'], string> = { ok: '✓', warn: '!', fail: '✗' }

/** The report as text, a line each and its fix under it; failed when a line is ✗. */
export function renderDoctor(report: readonly DoctorLine[]): { text: string; failed: boolean } {
  const text = report.map(l => `${GLYPH[l.mark]} ${l.text}${l.fix === undefined ? '' : `\n    ${l.fix}`}`).join('\n')
  return { text, failed: report.some(l => l.mark === 'fail') }
}
