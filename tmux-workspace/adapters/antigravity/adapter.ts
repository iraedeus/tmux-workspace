// The Antigravity adapter, as the core sees it (src/kit.ts, Adapter): an
// entry in Antigravity's hooks.json that `hook` answers.

import { existsSync, readFileSync } from 'node:fs'

import { onPath } from '../../src/kit.ts'
import type { Adapter } from '../../src/kit.ts'
import { agentLine, gatherAgentFacts } from '../lib/hookDoctor.ts'
import type { AgentFacts } from '../lib/hookDoctor.ts'
import { hooksText } from '../lib/hooksFile.ts'
import { ourCommands, removeHooks } from './antigravity.ts'
import { agyHome, HOOK, hooksPath, installAntigravity, readHooks, removeAntigravity } from './install.ts'

/** agy's subcommands that are no session: launch runs them as they are. */
const NO_SESSION = ['acp', 'mcp', 'plugin', 'plugins', 'remote-control', 'mic-serve', 'help', '--help', '-h', '--version']

export type AgyFacts = AgentFacts & { hook: string }

const isPresent = (env: NodeJS.ProcessEnv) => onPath('agy', env) || existsSync(agyHome(env))

export const antigravity: Adapter<AgyFacts> = {
  name: 'antigravity',
  label: 'Antigravity',
  command: 'agy',
  testedWith: '1.5.19',
  isPresent,
  isNoSession: args => args.includes('-p') || args.includes('--print') || NO_SESSION.includes(args[0] ?? ''),
  install: env => installAntigravity(env),
  remove: env => removeAntigravity(env),
  installsTo: 'Antigravity: ~/.gemini/config',
  setup: {
    path: env => hooksPath(env),
    isInstalled: env => {
      try {
        return readFileSync(hooksPath(env), 'utf8').includes(HOOK)
      } catch {
        return false
      }
    },
    question: env => `Antigravity (agy) is here: add the workspace's entry to ${hooksPath(env)}?`,
    takeOut: path => hooksText(removeHooks(readHooks(path))),
  },
  doctor: {
    gather: env => ({ ...gatherAgentFacts(env, 'antigravity', isPresent(env), hooksPath(env), () => ourCommands(readHooks(hooksPath(env)))), hook: HOOK }),
    lines: f => {
      const line = agentLine('Antigravity', 'antigravity', f, f.hook, 'agy lists them with /hooks')
      return line === undefined ? [] : [line]
    },
  },
}
