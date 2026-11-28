// `setup [--yes]` and `setup --undo`: it asks at the terminal before each
// change (--yes says yes to all; not a terminal and no --yes, no to all).

import { createInterface } from 'node:readline/promises'

import { setup as setUp, undoSetup } from '../setup.ts'
import type { SetupIo } from '../setup.ts'
import { needs } from './command.ts'
import type { Handler } from './command.ts'

export const setup: Handler = (a, { t, adapters }) => {
  const list = needs(adapters, 'setup')
  return {
    lasts: async () => {
      const say = (text: string) => process.stdout.write(`${text}\n`)
      const isTty = process.stdin.isTTY === true
      const rl = !a.yes && isTty ? createInterface({ input: process.stdin, output: process.stdout }) : null
      const io: SetupIo = {
        say,
        ask: async question => {
          if (a.yes) {
            say(`${question} yes`)
            return true
          }
          if (rl === null) {
            say(`${question} no (not a terminal: --yes says yes to all)`)
            return false
          }
          return /^y(es)?$/i.test((await rl.question(`${question} [y/N] `)).trim())
        },
      }
      try {
        await (a.undo ? undoSetup(process.env, io, t, list) : setUp(process.env, io, t, list))
      } finally {
        rl?.close()
      }
      return 0
    },
  }
}
