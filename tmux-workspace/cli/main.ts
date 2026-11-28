// The tmux-workspace command: runs one command and prints its answer, or with
// --quiet (the menu's commands, whose output tmux would show in the pane)
// tells it on the tmux status line; a failure says why the same way, and a
// quiet one still exits 0. A command that lasts (run, watch, setup, launch)
// is started here, and its exit code is this one's. The one place the core
// (src/) and the adapters (adapters/) meet: it hands the core the list.

import { ADAPTERS } from '../adapters/index.ts'
import { parseCommandLine } from '../src/args.ts'
import { dispatch, run } from '../src/cli.ts'
import { ConfigError } from '../src/config.ts'
import { WorkspaceError } from '../src/kit.ts'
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
  let quiet = false
  try {
    const a = parseCommandLine(process.argv.slice(2))
    quiet = a.quiet
    const t = runner()
    const answer = dispatch(a, { t, adapters: ADAPTERS, run: (words, tt) => run(words, tt, ADAPTERS) })
    if (typeof answer === 'object' && 'lasts' in answer) {
      answer.lasts().then(
        code => {
          // run ends with its agent: whatever it left waiting ends too.
          if (a.command === 'run') process.exit(code)
          process.exitCode = code
        },
        (err: unknown) => fail(err, false),
      )
      return
    }
    const out = typeof answer === 'string' ? answer : answer.text
    if (typeof answer === 'object') process.exitCode = answer.code
    if (!quiet) {
      if (out !== '') process.stdout.write(`${out}\n`)
    } else if (!SILENT.has(out)) tell(out, 2000)
    // keys --wait, in a popup: stay until a key is pressed.
    if (a.wait && process.stdin.isTTY) {
      process.stdout.write('\n  press a key to close')
      process.stdin.setRawMode(true)
      process.stdin.once('data', () => process.exit(0))
    }
  } catch (err) {
    fail(err, quiet)
  }
}

main()
