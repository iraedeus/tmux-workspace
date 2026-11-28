// The example plugin of docs/plugins.md, taken from the page as it is written
// and added by its steps: it must work, or the page is wrong.

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const CLI = join(ROOT, 'cli', 'tmux-workspace')
const SOCKET = `docs-test-${process.pid}`
const dir = mkdtempSync(join(tmpdir(), 'ws-docs-'))
const env = { ...process.env, TMUX_WORKSPACE_SOCKET: SOCKET, XDG_STATE_HOME: join(dir, 'state'), TMUX_WORKSPACE_CONFIG: join(dir, 'none.toml') }
delete env.TMUX
const t = (...args: string[]) => execFileSync('tmux', ['-L', SOCKET, ...args], { encoding: 'utf8', env })

after(() => {
  try {
    t('kill-server')
  } catch {
    // Not started.
  }
  rmSync(dir, { recursive: true, force: true })
})

/** The fenced block of `lang` that follows the line naming `file` in the page's "Writing one". */
function example(page: string, file: string, lang: string): string {
  const section = page.slice(page.indexOf('## Writing one'))
  const at = section.indexOf(`\`${file}\``)
  assert.ok(at >= 0, `the page names ${file}`)
  const m = new RegExp('```' + lang + '\\n([\\s\\S]*?)```').exec(section.slice(at))
  assert.ok(m?.[1] !== undefined, `a ${lang} block after ${file}`)
  return m[1]
}

test('the example plugin, as the page writes it, adds and shows the agent\'s events', async () => {
  const page = readFileSync(join(ROOT, 'docs', 'plugins.md'), 'utf8')
  const folder = join(dir, 'events')
  mkdirSync(folder)
  writeFileSync(join(folder, 'workspace.toml'), example(page, 'workspace.toml', 'toml'))
  writeFileSync(join(folder, 'events'), example(page, 'events', 'sh'))
  chmodSync(join(folder, 'events'), 0o755)

  assert.match(execFileSync(CLI, ['plugin', 'add', folder], { env, encoding: 'utf8' }), /added plugin "events" 0\.1\.0: block events/)

  t('-f', '/dev/null', 'new-session', '-d', '-s', 'docs', '-x', '120', '-y', '30', 'sleep 600')
  const main = t('display-message', '-p', '-t', 'docs', '#{pane_id}').trim()
  execFileSync(CLI, ['attach', '--main', main], { env })
  execFileSync(CLI, ['show', 'events', '--main', main], { env })
  const block = t('list-panes', '-t', main, '-F', '#{pane_id} #{@ws-block}').split('\n').find(l => l.endsWith(' events'))?.split(' ')[0] ?? ''
  assert.notEqual(block, '', 'the block is shown')
  await new Promise(r => setTimeout(r, 500))
  execFileSync(CLI, ['event', 'turn.end', '--main', main], { env })
  let screen = ''
  for (let i = 0; i < 60 && !screen.includes('turn.end'); i++) {
    await new Promise(r => setTimeout(r, 100))
    screen = t('capture-pane', '-p', '-J', '-t', block)
  }
  assert.match(screen, /"kind":"event","name":"turn\.end"/)
})
