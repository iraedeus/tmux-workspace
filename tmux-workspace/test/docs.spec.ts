// The example plugin of docs/plugins.md, taken from the page as it is written
// and added by its steps: it must work, or the page is wrong.

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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

const REPO = join(ROOT, '..')

test('the first block of the README, put in a config, reads clean and shows', () => {
  const page = readFileSync(join(REPO, 'README.md'), 'utf8')
  const section = page.slice(page.indexOf('## Your first block'))
  const toml = /```toml\n([\s\S]*?)```/.exec(section)?.[1]
  assert.ok(toml !== undefined, 'a toml block under "Your first block"')
  const name = /^name = "([^"]+)"/m.exec(toml)?.[1] ?? ''
  const key = /^key = "([^"]+)"/m.exec(toml)?.[1] ?? ''
  assert.ok(section.slice(0, section.indexOf('\n## ', 3)).includes(`\`${key}\``), `the section says to press ${key}`)
  const config = join(dir, 'first.toml')
  writeFileSync(config, toml)
  const env3 = { ...env, TMUX_WORKSPACE_CONFIG: config, XDG_STATE_HOME: join(dir, 'first-state') }
  assert.equal(execFileSync(CLI, ['check'], { env: env3, encoding: 'utf8' }).trim(), `${config}: 1 block, ${name}`)
  t('-f', '/dev/null', 'new-session', '-d', '-s', 'first', '-x', '120', '-y', '30', 'sleep 600')
  const main = t('display-message', '-p', '-t', 'first', '#{pane_id}').trim()
  execFileSync(CLI, ['attach', '--main', main], { env: env3 })
  execFileSync(CLI, ['show', name, '--main', main], { env: env3 })
  assert.match(t('list-panes', '-t', main, '-F', '#{@ws-block}'), new RegExp(`^${name}$`, 'm'))
})

/** The lines of a page's ```sh blocks that are tmux-workspace's commands or install.sh, its comments cut. */
function commands(page: string): string[] {
  const out: string[] = []
  for (const m of page.matchAll(/```sh\n([\s\S]*?)```/g)) {
    for (const raw of (m[1] ?? '').split('\n')) {
      const line = raw.replace(/\s+#.*$/, '').trim()
      if (line.startsWith('tmux-workspace ') || line.startsWith('./install.sh')) out.push(line)
    }
  }
  return out
}

test('every tmux-workspace command the README, start.md and troubleshooting.md show runs, in a home of its own', () => {
  const home = join(dir, 'start-home')
  mkdirSync(join(home, '.codex'), { recursive: true })
  const env2 = { ...env, HOME: home, CODEX_HOME: join(home, '.codex'), XDG_STATE_HOME: join(home, '.local', 'state'), XDG_CONFIG_HOME: join(home, '.config') }
  delete env2.TMUX_WORKSPACE_CONFIG
  t('-f', '/dev/null', 'new-session', '-d', '-s', 'start', 'sleep 600')
  // The pages' plugins come from a clone of claude-mods: stand-ins of theirs, by name.
  const mods = join(dir, 'claude-mods')
  for (const name of ['git-map', 'agents-status']) {
    mkdirSync(join(mods, name), { recursive: true })
    writeFileSync(join(mods, name, 'workspace.toml'), `[plugin]\nname = "${name}"\n`)
  }
  const ran: string[] = []
  for (const page of ['../../README.md', 'start.md', 'troubleshooting.md']) {
    for (const line of commands(readFileSync(join(ROOT, 'docs', page), 'utf8'))) {
      const words = line.replaceAll('~/Projects/tmux-workspace', REPO).replaceAll('~/Projects/claude-mods', mods).split(/\s+/)
      const [cmd, ...args] = words[0] === './install.sh' ? ['sh', join(REPO, 'install.sh'), ...words.slice(1)] : [CLI, ...words.slice(1)]
      try {
        execFileSync(cmd ?? '', args, { env: env2, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
      } catch (err) {
        assert.fail(`${page}: \`${line}\` failed: ${String((err as { stderr?: unknown }).stderr ?? err)}`)
      }
      ran.push(line)
    }
  }
  assert.ok(ran.includes('tmux-workspace doctor') && ran.includes('./install.sh'), ran.join('\n'))
  assert.ok(ran.some(l => l.startsWith('tmux-workspace adapter install codex')))
})

/** A heading's anchor as GitHub makes it: lower case, spaces to dashes, most punctuation gone. */
function anchor(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-')
}

test('the links between the pages lead to files and headings that are there', () => {
  const pages = [
    join(REPO, 'README.md'),
    join(REPO, 'CHANGELOG.md'),
    join(REPO, 'tmux-workspace', 'README.md'),
    ...['start.md', 'troubleshooting.md', 'plugins.md', 'adapters.md'].map(p => join(ROOT, 'docs', p)),
  ]
  const broken: string[] = []
  for (const page of pages) {
    const text = readFileSync(page, 'utf8').replace(/```[\s\S]*?```/g, '')
    for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      const link = m[1] ?? ''
      if (/^[a-z]+:/.test(link)) continue
      const [file = '', hash] = link.split('#')
      const target = file === '' ? page : join(dirname(page), file)
      if (!existsSync(target)) {
        broken.push(`${page}: ${link} (no file)`)
        continue
      }
      // A folder, or a file that is no page: being there is enough.
      if (hash === undefined || !target.endsWith('.md')) continue
      const body = readFileSync(target, 'utf8')
      const anchors = [...body.replace(/```[\s\S]*?```/g, '').matchAll(/^#+ (.+)$/gm)].map(h => anchor(h[1] ?? ''))
      if (!anchors.includes(hash)) broken.push(`${page}: ${link} (no heading)`)
    }
  }
  assert.deepEqual(broken, [])
})

test('the pages show no agents-map and no Russian: the alpha is in English, its examples git-map and agents-status', () => {
  const pages = ['README.md', 'tmux-workspace/README.md', ...['start.md', 'troubleshooting.md', 'plugins.md', 'adapters.md'].map(p => `tmux-workspace/docs/${p}`)]
  const found: string[] = []
  for (const page of pages) {
    readFileSync(join(REPO, page), 'utf8')
      .split('\n')
      .forEach((line, i) => {
        if (/agents-map|\p{Script=Cyrillic}/u.test(line)) found.push(`${page}:${i + 1}: ${line}`)
      })
  }
  assert.deepEqual(found, [])
})

test('the config page says what of TOML the config reads, and what it does not', () => {
  const page = readFileSync(join(ROOT, 'README.md'), 'utf8')
  const config = page.slice(page.indexOf('## Config'), page.indexOf('\n## ', page.indexOf('## Config') + 3))
  assert.match(config, /subset of TOML/)
  assert.match(config, /inline tables/)
  assert.match(config, /multi-line strings/)
})
