// The tmux-workspace command: runs one command and prints its answer, or with
// --quiet (the menu's commands, whose output tmux would show in the pane)
// tells it on the tmux status line; a failure says why the same way, and a
// quiet one still exits 0. The one place the core (src/) and the adapters
// (adapters/) meet: it hands the core the list of adapters.

import { createInterface } from 'node:readline/promises'

import { ADAPTERS } from '../adapters/index.ts'
import { runAgent } from '../src/agentRun.ts'
import { parseArgs, run, watch } from '../src/cli.ts'
import { ConfigError } from '../src/config.ts'
import { diagnose, gatherFacts, renderDoctor } from '../src/doctor.ts'
import { CLI, WorkspaceError } from '../src/kit.ts'
import { runLaunch } from '../src/launch.ts'
import { setup, undoSetup } from '../src/setup.ts'
import type { SetupIo } from '../src/setup.ts'
import { runner } from '../src/tmux.ts'

/** Answers that need no word: what changed is on screen. */
const SILENT = new Set(['', 'shown', 'hidden', 'floating', 'docked', 'swapped'])

function tell(text: string, ms: number): void {
  try {
    runner()(['display-message', '-d', String(ms), `tmux-workspace: ${text}`])
  } catch {
    // No client to tell.
  }
}

function fail(err: unknown, quiet: boolean): void {
  const message = err instanceof WorkspaceError || err instanceof ConfigError ? err.message : String(err)
  // Quiet runs under run-shell, which answers a non-zero exit with a view of
  // "returned 1" over the pane, and the pane takes no keys until it is left:
  // the status line has said why already.
  if (quiet) tell(message.split('\n')[0] ?? '', 5000)
  else {
    process.stderr.write(`tmux-workspace: ${message}\n`)
    process.exitCode = 1
  }
}

function main(): void {
  const argv = process.argv.slice(2).map((a, i) => (i === 0 && a === '--version' ? 'version' : a))
  if (argv[0] === 'launch') {
    // The agent's own arguments follow: none of them is this command's.
    try {
      process.exitCode = runLaunch(argv.slice(1), CLI, ADAPTERS)
    } catch (err) {
      fail(err, false)
    }
    return
  }
  let quiet = false
  try {
    quiet = parseArgs(argv).quiet
    if (parseArgs(argv).command === 'run') {
      // The agent's run lasts as long as the agent; its exit code is this one's.
      runAgent(argv).then(code => process.exit(code), (err: unknown) => fail(err, false))
      return
    }
    if (parseArgs(argv).command === 'setup') {
      const args = parseArgs(argv)
      const say = (text: string) => process.stdout.write(`${text}\n`)
      const isTty = process.stdin.isTTY === true
      const rl = !args.yes && isTty ? createInterface({ input: process.stdin, output: process.stdout }) : null
      const io: SetupIo = {
        say,
        ask: async question => {
          if (args.yes) {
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
      const done = args.undo ? undoSetup(process.env, io, runner(), ADAPTERS) : setup(process.env, io, runner(), ADAPTERS)
      done.then(
        () => rl?.close(),
        (err: unknown) => {
          rl?.close()
          fail(err, false)
        },
      )
      return
    }
    if (parseArgs(argv).command === 'doctor') {
      const { text, failed } = renderDoctor(diagnose(gatherFacts(process.env, runner(), ADAPTERS), ADAPTERS))
      process.stdout.write(`${text}\n`)
      if (failed) process.exitCode = 1
      return
    }
    if (parseArgs(argv).command === 'watch' && !parseArgs(argv).path) {
      // Lasts until whoever reads it goes away.
      watch(argv)
      return
    }
    const out = run(argv, runner(), ADAPTERS)
    if (!quiet) {
      if (out !== '') process.stdout.write(`${out}\n`)
    } else if (!SILENT.has(out)) tell(out, 2000)
    // keys --wait, in a popup: stay until a key is pressed.
    if (parseArgs(argv).wait && process.stdin.isTTY) {
      process.stdout.write('\n  press a key to close')
      process.stdin.setRawMode(true)
      process.stdin.once('data', () => process.exit(0))
    }
  } catch (err) {
    fail(err, quiet)
  }
}

main()
