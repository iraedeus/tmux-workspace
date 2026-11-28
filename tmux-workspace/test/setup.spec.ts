import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

import { ADAPTERS } from '../adapters/index.ts'
import { ROOT } from '../src/kit.ts'
import { setup, undoSetup } from '../src/setup.ts'
import type { SetupIo } from '../src/setup.ts'

const CLI = join(ROOT, 'cli', 'tmux-workspace')

/** A home of its own: a tmux.conf with a line in it, Codex with a hook of its own, agy there too. */
function home(): { env: NodeJS.ProcessEnv; tmuxConf: string; codexHooks: string; agyHooks: string; link: string } {
  const h = mkdtempSync(join(tmpdir(), 'ws-setup-'))
  mkdirSync(join(h, '.codex'))
  mkdirSync(join(h, '.gemini'))
  const tmuxConf = join(h, '.tmux.conf')
  writeFileSync(tmuxConf, 'set -g mouse on\n')
  const codexHooks = join(h, '.codex', 'hooks.json')
  writeFileSync(codexHooks, '{\n    "hooks": { "Stop": [ { "hooks": [ { "type": "command", "command": "notify-send done" } ] } ] }\n}\n')
  // A PATH of its own: Claude Code and Codex there (stand-ins), agy not; tmux and node for install.sh.
  const bin = join(h, 'agents')
  mkdirSync(bin)
  for (const name of ['claude', 'codex']) writeFileSync(join(bin, name), `#!/bin/sh\necho "${name}-ran $*"\n`, { mode: 0o755 })
  const tools = ['tmux', 'node'].map(n => dirname(execFileSync('sh', ['-c', `command -v ${n}`], { encoding: 'utf8' }).trim()))
  writeFileSync(join(h, '.zshrc'), 'export EDITOR=vim\n')
  // A tmux server of its own: setup's doctor and --undo's unbind must never reach the workspace's own (socket tmux-workspace), the person's.
  const env = { TMUX_WORKSPACE_SOCKET: `ws-setup-${process.pid}`, HOME: h, SHELL: '/bin/zsh', PATH: [bin, ...tools, '/usr/bin', '/bin'].join(':'), XDG_STATE_HOME: join(h, '.local', 'state'), XDG_CONFIG_HOME: join(h, '.config'), CODEX_HOME: join(h, '.codex') }
  return { env, tmuxConf, codexHooks, agyHooks: join(h, '.gemini', 'config', 'hooks.json'), link: join(h, '.local', 'bin', 'tmux-workspace') }
}

/** Answers yes, or no, to every question; keeps what was asked and said. */
function io(answer: boolean): SetupIo & { asked: string[]; said: string[] } {
  const asked: string[] = []
  const said: string[] = []
  return {
    asked,
    said,
    ask: async q => {
      asked.push(q)
      return answer
    },
    say: t => {
      said.push(t)
    },
  }
}

const noServer = () => {
  throw new Error('no server running')
}

test('yes to all: the command on PATH, the bind line in tmux.conf, the adapters of the agents found', async () => {
  const h = home()
  const answers = io(true)
  await setup(h.env, answers, noServer, ADAPTERS)
  assert.equal(readlinkSync(h.link), CLI)
  assert.match(readFileSync(h.tmuxConf, 'utf8'), new RegExp(`^set -g mouse on\\n[\\s\\S]*run-shell "${CLI} bind"\\n$`))
  const codex = JSON.parse(readFileSync(h.codexHooks, 'utf8')) as { hooks: Record<string, unknown[]> }
  assert.ok(JSON.stringify(codex).includes('notify-send done'), 'its own hook stays')
  assert.ok(JSON.stringify(codex).includes('adapters/codex/hook'))
  assert.ok(readFileSync(h.agyHooks, 'utf8').includes('adapters/antigravity/hook'))
  assert.equal(answers.asked.length, 5)
  // Agents started from a terminal: a function each, for the agents found, sourced from the shell's rc.
  const shell = readFileSync(join(h.env.XDG_CONFIG_HOME ?? '', 'tmux-workspace', 'shell.sh'), 'utf8')
  assert.match(shell, new RegExp(`^claude\\(\\) \\{ '?${CLI}'? launch claude "\\$@"; \\}$`, 'm'))
  assert.match(shell, /^codex\(\) \{ .* launch codex "\$@"; \}$/m)
  assert.doesNotMatch(shell, /agy\(\)/)
  assert.match(readFileSync(join(h.env.HOME ?? '', '.zshrc'), 'utf8'), /^export EDITOR=vim\n[\s\S]*\. .*tmux-workspace\/shell\.sh/)
  assert.match(answers.said.join('\n'), /plugin add/)
})

test('again: nothing is done twice, nothing is asked that is done', async () => {
  const h = home()
  await setup(h.env, io(true), noServer, ADAPTERS)
  const before = [readFileSync(h.tmuxConf, 'utf8'), readFileSync(h.codexHooks, 'utf8'), readFileSync(h.agyHooks, 'utf8')]
  const again = io(true)
  await setup(h.env, again, noServer, ADAPTERS)
  assert.deepEqual([readFileSync(h.tmuxConf, 'utf8'), readFileSync(h.codexHooks, 'utf8'), readFileSync(h.agyHooks, 'utf8')], before)
  assert.deepEqual(again.asked, [])
})

test('undo puts every file back byte for byte, and takes the link and its own record away', async () => {
  const h = home()
  const conf = readFileSync(h.tmuxConf, 'utf8')
  const zshrc = readFileSync(join(h.env.HOME ?? '', '.zshrc'), 'utf8')
  const codex = readFileSync(h.codexHooks, 'utf8')
  await setup(h.env, io(true), noServer, ADAPTERS)
  const said = io(true)
  await undoSetup(h.env, said, noServer, ADAPTERS)
  assert.equal(readFileSync(h.tmuxConf, 'utf8'), conf)
  assert.equal(readFileSync(h.codexHooks, 'utf8'), codex)
  assert.equal(readFileSync(join(h.env.HOME ?? '', '.zshrc'), 'utf8'), zshrc)
  assert.equal(existsSync(join(h.env.XDG_CONFIG_HOME ?? '', 'tmux-workspace', 'shell.sh')), false)
  assert.equal(existsSync(h.agyHooks), false, 'it was not there before')
  assert.equal(existsSync(h.link), false)
  assert.equal(existsSync(join(h.env.XDG_STATE_HOME ?? '', 'tmux-workspace', 'setup.json')), false)
  assert.match(said.said.join('\n'), /put back/)
})

test('a file changed since: undo takes out only its own part, and says so', async () => {
  const h = home()
  await setup(h.env, io(true), noServer, ADAPTERS)
  writeFileSync(h.tmuxConf, `${readFileSync(h.tmuxConf, 'utf8')}set -g status off\n`)
  const said = io(true)
  await undoSetup(h.env, said, noServer, ADAPTERS)
  assert.equal(readFileSync(h.tmuxConf, 'utf8'), 'set -g mouse on\nset -g status off\n')
  assert.match(said.said.join('\n'), /changed since/)
})

test('no to all: nothing changes', async () => {
  const h = home()
  const conf = readFileSync(h.tmuxConf, 'utf8')
  await setup(h.env, io(false), noServer, ADAPTERS)
  assert.equal(existsSync(h.link), false)
  assert.equal(readFileSync(h.tmuxConf, 'utf8'), conf)
  assert.equal(existsSync(h.agyHooks), false)
})

test('a file of its own where the link would go is left alone', async () => {
  const h = home()
  mkdirSync(join(h.env.HOME ?? '', '.local', 'bin'), { recursive: true })
  writeFileSync(h.link, '#!/bin/sh\necho mine\n')
  const said = io(true)
  await setup(h.env, said, noServer, ADAPTERS)
  assert.equal(lstatSync(h.link).isSymbolicLink(), false)
  assert.match(said.said.join('\n'), /left alone/)
})

test('no tmux.conf: it goes where tmux looks first, the XDG one', async () => {
  const h = home()
  rmSync(h.tmuxConf)
  await setup(h.env, io(true), noServer, ADAPTERS)
  const xdg = join(h.env.XDG_CONFIG_HOME ?? '', 'tmux', 'tmux.conf')
  assert.match(readFileSync(xdg, 'utf8'), /run-shell .* bind/)
  await undoSetup(h.env, io(true), noServer, ADAPTERS)
  assert.equal(existsSync(xdg), false)
})

test('install.sh from the clone sets up with --yes, and --undo takes it away', () => {
  const h = home()
  const script = join(ROOT, '..', 'install.sh')
  const out = execFileSync('sh', [script, '--yes'], { env: h.env, encoding: 'utf8' })
  assert.match(out, /tmux-workspace/)
  assert.equal(readlinkSync(h.link), CLI)
  // --undo unbinds the server its environment names, and no other.
  const sock = h.env.TMUX_WORKSPACE_SOCKET ?? ''
  const tmux = (...args: string[]) => execFileSync('tmux', ['-L', sock, '-f', '/dev/null', ...args], { encoding: 'utf8' })
  tmux('new-session', '-d', '-s', 'setup', 'sleep 60')
  try {
    tmux('set-option', '-g', '@ws-cli', CLI)
    execFileSync('sh', [script, '--undo'], { env: h.env, encoding: 'utf8' })
    assert.equal(existsSync(h.link), false)
    assert.equal(tmux('show-options', '-g', '-v', '-q', '@ws-cli').trim(), '', "the server of the test's own socket is unbound")
  } finally {
    tmux('kill-server')
  }
})

test('the functions in shell.sh hand the agent to launch, in zsh and in bash: a plain subcommand runs as it is', async () => {
  const h = home()
  await setup(h.env, io(true), noServer, ADAPTERS)
  const shell = join(h.env.XDG_CONFIG_HOME ?? '', 'tmux-workspace', 'shell.sh')
  for (const sh of ['zsh', 'bash']) {
    // The function, not the agent on PATH, takes the name: it hands codex to launch, which runs exec as it is.
    assert.match(execFileSync(sh, ['-c', `. '${shell}'; type codex`], { env: h.env, encoding: 'utf8' }), /function/, sh)
    const out = execFileSync(sh, ['-c', `. '${shell}'; codex exec hi`], { env: h.env, encoding: 'utf8' })
    assert.equal(out.trim(), 'codex-ran exec hi', sh)
  }
})

test('a shell it does not know gets no rc line, and says so', async () => {
  const h = home()
  const said = io(true)
  await setup({ ...h.env, SHELL: '/usr/bin/fish' }, said, noServer, ADAPTERS)
  assert.match(said.said.join('\n'), /fish: add .*shell\.sh.* yourself/)
})

test('a record written before the adapters described themselves still undoes: each file by its adapter, an unknown one left alone', async () => {
  const h = home()
  const hook = join(ROOT, 'adapters', 'codex', 'hook')
  const agyHook = join(ROOT, 'adapters', 'antigravity', 'hook')
  // As setup.json of tmux-workspace 0.5.0 has it: `what` is codex or antigravity.
  const theirs = { type: 'command', command: 'notify-send done' }
  const later = { type: 'command', command: 'added-later' }
  writeFileSync(h.codexHooks, JSON.stringify({ hooks: { Stop: [{ hooks: [theirs] }, { hooks: [{ type: 'command', command: `'${hook}'`, async: true }] }, { hooks: [later] }] } }))
  mkdirSync(dirname(h.agyHooks), { recursive: true })
  writeFileSync(h.agyHooks, JSON.stringify({ mine: { Stop: [theirs] }, 'tmux-workspace': { Stop: [{ type: 'command', command: `'${agyHook}' Stop` }] } }))
  const other = join(h.env.HOME ?? '', 'other.json')
  writeFileSync(other, 'changed\n')
  const record = {
    version: 1,
    changes: [
      { kind: 'file', what: 'codex', path: h.codexHooks, before: 'as it was', after: 'as setup left it' },
      { kind: 'file', what: 'antigravity', path: h.agyHooks, before: null, after: 'as setup left it' },
      { kind: 'file', what: 'gemini', path: other, before: null, after: 'as setup left it' },
    ],
  }
  mkdirSync(join(h.env.XDG_STATE_HOME ?? '', 'tmux-workspace'), { recursive: true })
  writeFileSync(join(h.env.XDG_STATE_HOME ?? '', 'tmux-workspace', 'setup.json'), JSON.stringify(record))
  const said = io(true)
  await undoSetup(h.env, said, noServer, ADAPTERS)
  assert.deepEqual(JSON.parse(readFileSync(h.codexHooks, 'utf8')), { hooks: { Stop: [{ hooks: [theirs] }, { hooks: [later] }] } })
  assert.deepEqual(JSON.parse(readFileSync(h.agyHooks, 'utf8')), { mine: { Stop: [theirs] } })
  assert.equal(readFileSync(other, 'utf8'), 'changed\n')
  assert.match(said.said.join('\n'), /no adapter "gemini" knows its part: left as it is/)
})
