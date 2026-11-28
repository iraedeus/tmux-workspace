// The agents-map block: the works planned in the repository's `.agents`, their
// stages and subtasks with their states. For now it prints them as JSON.
//
//   agentsBlock.ts --cwd <a folder of the repository> --json

import { execFileSync } from 'node:child_process'

import { loadWorks } from './agents/works.ts'

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i < 0 ? undefined : process.argv[i + 1]
}

/** The repository's top folder, or the folder itself outside git. */
function rootOf(cwd: string): string {
  try {
    return execFileSync('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return cwd
  }
}

const cwd = arg('cwd') ?? process.cwd()
if (!process.argv.includes('--json')) {
  process.stderr.write('usage: agents --cwd <folder> --json\n')
  process.exit(2)
}
process.stdout.write(`${JSON.stringify(loadWorks(rootOf(cwd)), null, 2)}\n`)
