// The Claude Code adapter, as the core sees it (src/kit.ts, Adapter). The
// adapter itself is this plugin's mod (register.ts), which Claude Code loads
// once the plugin is installed: there is nothing for `adapter install` to put
// anywhere. This file is the core's, not the mod's: tsconfig.json leaves it
// out of the mod's check.

import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { onPath } from '../../src/kit.ts'
import type { Adapter } from '../../src/kit.ts'

/** The marketplace this repository is to Claude Code: tmux-workspace installs as `tmux-workspace@<it>`. */
export const MARKETPLACE = 'tmux-workspace'
export const CLAUDE_PLUGIN = `tmux-workspace@${MARKETPLACE}`

/** Claude Code's subcommands that are no session: launch runs them as they are. */
const NO_SESSION = ['mcp', 'config', 'doctor', 'update', 'install', 'plugin', 'migrate-installer', 'setup-token', '--version', '-v', '--help', '-h']

/** Claude Code on PATH, and the tmux-workspace plugin as Claude Code has it: its version, and its id (`tmux-workspace@<marketplace>`). */
export type ClaudeFacts = { onPath: boolean; installed?: string; id?: string }

export const claudeCode: Adapter<ClaudeFacts> = {
  name: 'claude-code',
  label: 'Claude Code',
  command: 'claude',
  testedWith: '2.1.332',
  isPresent: env => onPath('claude', env),
  isNoSession: args => args.includes('-p') || args.includes('--print') || NO_SESSION.includes(args[0] ?? ''),
  // Claude Code draws in 256 colours inside tmux unless told it has true colour.
  sessionEnv: { CLAUDE_CODE_TMUX_TRUECOLOR: '1' },
  installHint: `Claude Code's adapter is this plugin's mod: /plugin install ${CLAUDE_PLUGIN} in Claude Code`,
  doctor: {
    gather: env => {
      let installed: string | undefined
      let id: string | undefined
      try {
        const file = join(env.HOME || homedir(), '.claude', 'plugins', 'installed_plugins.json')
        const doc = JSON.parse(readFileSync(file, 'utf8')) as { plugins?: Record<string, { version?: string }[]> }
        // From whichever marketplace it came: the one this repository is, a fork's, an older name.
        const found = Object.entries(doc.plugins ?? {}).find(([key]) => key.startsWith('tmux-workspace@'))
        installed = found?.[1]?.[0]?.version
        if (installed !== undefined) id = found?.[0]
      } catch {
        // Not installed in Claude Code.
      }
      return { onPath: onPath('claude', env), ...(installed === undefined ? {} : { installed }), ...(id === undefined ? {} : { id }) }
    },
    lines: (f, core) => {
      if (f.installed !== undefined && f.installed !== core.version) {
        return [{ mark: 'warn', text: `Claude Code: tmux-workspace ${f.installed} installed, this copy is ${core.version}`, fix: `/plugin update ${f.id ?? CLAUDE_PLUGIN}, at a Claude Code prompt` }]
      }
      if (f.installed !== undefined) return [{ mark: 'ok', text: `Claude Code: tmux-workspace ${f.installed} installed` }]
      if (f.onPath) return [{ mark: 'warn', text: 'Claude Code: the tmux-workspace plugin is not installed', fix: `/plugin install ${CLAUDE_PLUGIN}, at a Claude Code prompt` }]
      return []
    },
  },
}
