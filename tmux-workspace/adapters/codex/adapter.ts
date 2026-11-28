// The Codex adapter, as the core sees it (src/kit.ts, Adapter): hooks in
// Codex's hooks.json that `hook` answers.

import { existsSync, readFileSync } from 'node:fs'

import { onPath } from '../../src/kit.ts'
import type { Adapter } from '../../src/kit.ts'
import { agentLine, gatherAgentFacts } from '../lib/hookDoctor.ts'
import type { AgentFacts } from '../lib/hookDoctor.ts'
import { hooksText } from '../lib/hooksFile.ts'
import { ourCommands, removeHooks } from './codex.ts'
import { codexHome, HOOK, hooksPath, installCodex, readHooks, removeCodex } from './install.ts'

/** Codex's subcommands that are no session: launch runs them as they are. */
const NO_SESSION = [
  'agents', 'exec', 'e', 'review', 'login', 'logout', 'mcp', 'mcp-server', 'plugin', 'app-server', 'remote-control', 'completion', 'update', 'doctor',
  'sandbox', 'debug', 'apply', 'a', 'archive', 'delete', 'unarchive', 'migrate-rollouts', 'migrate-nfs-db', 'cloud', 'exec-server', 'features', 'help',
  '--help', '-h', '--version', '-V',
]

export type CodexFacts = AgentFacts & { hook: string }

const isPresent = (env: NodeJS.ProcessEnv) => onPath('codex', env) || existsSync(codexHome(env))

export const codex: Adapter<CodexFacts> = {
  name: 'codex',
  label: 'Codex',
  command: 'codex',
  testedWith: '0.172.0',
  isPresent,
  isNoSession: args => NO_SESSION.includes(args[0] ?? ''),
  install: env => installCodex(env),
  remove: env => removeCodex(env),
  installsTo: 'Codex: $CODEX_HOME, default ~/.codex',
  setup: {
    path: env => hooksPath(env),
    isInstalled: env => {
      try {
        return readFileSync(hooksPath(env), 'utf8').includes(HOOK)
      } catch {
        return false
      }
    },
    question: env => `Codex is here: add the workspace's hooks to ${hooksPath(env)}?`,
    takeOut: path => hooksText(removeHooks(readHooks(path))),
  },
  doctor: {
    gather: env => ({ ...gatherAgentFacts(env, 'codex', isPresent(env), hooksPath(env), () => ourCommands(readHooks(hooksPath(env)))), hook: HOOK }),
    lines: f => {
      const line = agentLine(
        'Codex',
        'codex',
        f,
        f.hook,
        'in Codex, /hooks and trust them; if /hooks does not list them, codex app-server daemon restart (it ends the open sessions)',
        'send Codex a message: it starts its session, and runs SessionStart, with the first one, not when its window opens',
      )
      return line === undefined ? [] : [line]
    },
  },
}
