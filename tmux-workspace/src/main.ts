// The tmux-workspace command: runs one command, prints its answer, and on a
// failure says why, on stderr and, from a key binding, on the tmux client.

import { run, runner } from './cli.ts'
import { ConfigError } from './config.ts'
import { WorkspaceError } from './workspace.ts'

function main(): void {
  try {
    const out = run(process.argv.slice(2))
    if (out !== '') process.stdout.write(`${out}\n`)
  } catch (err) {
    const message = err instanceof WorkspaceError || err instanceof ConfigError ? err.message : String(err)
    process.stderr.write(`tmux-workspace: ${message}\n`)
    // From a key binding nobody reads stderr: tell the client instead.
    if (process.env.TMUX) {
      try {
        runner()(['display-message', '-d', '5000', `tmux-workspace: ${message.split('\n')[0] ?? ''}`])
      } catch {
        // No client to tell.
      }
    }
    process.exitCode = 1
  }
}

main()
