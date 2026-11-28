// Where the mod's TUI runs: the tmux pane and client Claude Code is in, node,
// and the plugin's data folder the TUI reads the mod's state from.

import type { EngineInterface } from 'claude-code'

type $T = EngineInterface

export type Host = { pane: string; client: string; node: string }

/** Claude Code's tmux pane, its first client and node, or null outside tmux. */
export async function tmuxHost($: $T): Promise<Host | null> {
  const script = [
    'printf "%s\\n%s\\n" "$TMUX" "$TMUX_PANE"',
    'command -v node || echo',
    '[ -n "$TMUX_PANE" ] && tmux list-clients -F "#{client_name}" ' +
      '-t "$(tmux display-message -p -t "$TMUX_PANE" "#{session_id}")" | head -n 1',
  ].join('; ')
  const env = await $.process.run(['sh', '-c', script])
  const [socket = '', pane = '', node = '', client = ''] = env.stdout.split('\n').map(l => l.trim())
  if (socket === '' || pane === '' || node === '') return null
  return { pane, client, node }
}

/**
 * The tmux-workspace command when a workspace is bound on Claude Code's tmux
 * server (its `bind` sets @ws-cli), else null.
 */
export async function workspaceCli($: $T): Promise<string | null> {
  const res = await $.process.run(['sh', '-c', '[ -n "$TMUX" ] && tmux show-options -gqv @ws-cli || true'])
  const cli = res.stdout.trim()
  return cli === '' ? null : cli
}

/** How long a session that starts waits for the workspace to bind, in 0.5 s steps. */
const JOIN_TRIES = 20

/**
 * Adds this plugin to the tmux workspace's registry (`plugin add`), so the
 * workspace has its block: from the folder Claude Code keeps the plugin in
 * now, a new one after each update. The workspace may bind a moment after
 * this session starts, so this waits for it a while; outside tmux, or with no
 * workspace, it does nothing. Adding the same folder again changes nothing.
 */
export async function joinWorkspace($: $T): Promise<void> {
  if ((await tmuxHost($)) === null) return
  for (let i = 0; i < JOIN_TRIES; i++) {
    const cli = await workspaceCli($)
    if (cli !== null) {
      await $.process.run(['sh', cli, 'plugin', 'add', $.plugin.root], { timeoutMs: 15000 })
      return
    }
    await $.clock.sleep(500)
  }
}

export function shellQuote(s: string): string {
  return `'${s.replaceAll("'", `'\\''`)}'`
}

/** The argv that runs one of the mod's TUI scripts with node. */
export function tuiArgv($: $T, host: { node: string }, script: string, args: string[]): string[] {
  return [
    host.node,
    '--experimental-strip-types',
    '--no-warnings',
    '--import',
    `${$.plugin.root}/tui/loader.mjs`,
    `${$.plugin.root}/tui/${script}`,
    ...args,
  ]
}

/** Runs a TUI script and waits for it (the floating pane's --spawn and --kill). */
export async function runTui($: $T, host: { node: string }, script: string, args: string[]) {
  await $.process.run(tuiArgv($, host, script, args), { timeoutMs: 15000 })
}

/** Opens a TUI script in a tmux popup centred over Claude Code; returns at once. */
export function openPopup($: $T, host: Host, title: string, script: string, args: string[], cwd: string) {
  const command = tuiArgv($, host, script, args).map(shellQuote).join(' ')
  const argv = [
    'tmux',
    'display-popup',
    '-E',
    '-c',
    host.client,
    '-t',
    host.pane,
    '-d',
    cwd,
    '-w',
    '80%',
    '-h',
    '80%',
    '-b',
    'rounded',
    '-S',
    'fg=blue',
    '-T',
    ` ${title} `,
    command,
  ]
  // display-popup waits for the popup to close; let it run on its own.
  void (async () => {
    try {
      for await (const chunk of $.process.spawn({ argv })) void chunk
    } catch {
      // tmux refused: nothing was drawn.
    }
  })()
}

let data: Promise<string> | null = null

/** This plugin's data folder, kept across updates (CLAUDE_PLUGIN_DATA). */
export function dataDir($: $T): Promise<string> {
  data ??= $.process.hookEnv().then(env => {
    const dir = env.CLAUDE_PLUGIN_DATA
    if (dir === undefined || dir === '') throw new Error('no plugin data folder')
    return dir
  })
  data.catch(() => {
    data = null
  })
  return data
}

/** The folder this session's files live in, under the data folder. */
export async function sessionDir($: $T): Promise<string> {
  return `${await dataDir($)}/sessions/${await $.session.id()}`
}
