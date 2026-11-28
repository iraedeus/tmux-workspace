import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { ROOT } from '../src/config.ts'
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
  const env = { HOME: h, PATH: process.env.PATH, XDG_STATE_HOME: join(h, '.local', 'state'), XDG_CONFIG_HOME: join(h, '.config'), CODEX_HOME: join(h, '.codex') }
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
  await setup(h.env, answers, noServer)
  assert.equal(readlinkSync(h.link), CLI)
  assert.match(readFileSync(h.tmuxConf, 'utf8'), new RegExp(`^set -g mouse on\\n[\\s\\S]*run-shell "${CLI} bind"\\n$`))
  const codex = JSON.parse(readFileSync(h.codexHooks, 'utf8')) as { hooks: Record<string, unknown[]> }
  assert.ok(JSON.stringify(codex).includes('notify-send done'), 'its own hook stays')
  assert.ok(JSON.stringify(codex).includes('adapters/codex/hook'))
  assert.ok(readFileSync(h.agyHooks, 'utf8').includes('adapters/antigravity/hook'))
  assert.equal(answers.asked.length, 4)
  assert.match(answers.said.join('\n'), /plugin add/)
})

test('again: nothing is done twice, nothing is asked that is done', async () => {
  const h = home()
  await setup(h.env, io(true), noServer)
  const before = [readFileSync(h.tmuxConf, 'utf8'), readFileSync(h.codexHooks, 'utf8'), readFileSync(h.agyHooks, 'utf8')]
  const again = io(true)
  await setup(h.env, again, noServer)
  assert.deepEqual([readFileSync(h.tmuxConf, 'utf8'), readFileSync(h.codexHooks, 'utf8'), readFileSync(h.agyHooks, 'utf8')], before)
  assert.deepEqual(again.asked, [])
})

test('undo puts every file back byte for byte, and takes the link and its own record away', async () => {
  const h = home()
  const conf = readFileSync(h.tmuxConf, 'utf8')
  const codex = readFileSync(h.codexHooks, 'utf8')
  await setup(h.env, io(true), noServer)
  const said = io(true)
  await undoSetup(h.env, said, noServer)
  assert.equal(readFileSync(h.tmuxConf, 'utf8'), conf)
  assert.equal(readFileSync(h.codexHooks, 'utf8'), codex)
  assert.equal(existsSync(h.agyHooks), false, 'it was not there before')
  assert.equal(existsSync(h.link), false)
  assert.equal(existsSync(join(h.env.XDG_STATE_HOME ?? '', 'tmux-workspace', 'setup.json')), false)
  assert.match(said.said.join('\n'), /put back/)
})

test('a file changed since: undo takes out only its own part, and says so', async () => {
  const h = home()
  await setup(h.env, io(true), noServer)
  writeFileSync(h.tmuxConf, `${readFileSync(h.tmuxConf, 'utf8')}set -g status off\n`)
  const said = io(true)
  await undoSetup(h.env, said, noServer)
  assert.equal(readFileSync(h.tmuxConf, 'utf8'), 'set -g mouse on\nset -g status off\n')
  assert.match(said.said.join('\n'), /changed since/)
})

test('no to all: nothing changes', async () => {
  const h = home()
  const conf = readFileSync(h.tmuxConf, 'utf8')
  await setup(h.env, io(false), noServer)
  assert.equal(existsSync(h.link), false)
  assert.equal(readFileSync(h.tmuxConf, 'utf8'), conf)
  assert.equal(existsSync(h.agyHooks), false)
})

test('a file of its own where the link would go is left alone', async () => {
  const h = home()
  mkdirSync(join(h.env.HOME ?? '', '.local', 'bin'), { recursive: true })
  writeFileSync(h.link, '#!/bin/sh\necho mine\n')
  const said = io(true)
  await setup(h.env, said, noServer)
  assert.equal(lstatSync(h.link).isSymbolicLink(), false)
  assert.match(said.said.join('\n'), /left alone/)
})

test('no tmux.conf: it goes where tmux looks first, the XDG one', async () => {
  const h = home()
  rmSync(h.tmuxConf)
  await setup(h.env, io(true), noServer)
  const xdg = join(h.env.XDG_CONFIG_HOME ?? '', 'tmux', 'tmux.conf')
  assert.match(readFileSync(xdg, 'utf8'), /run-shell .* bind/)
  await undoSetup(h.env, io(true), noServer)
  assert.equal(existsSync(xdg), false)
})

test('install.sh from the clone sets up with --yes, and --undo takes it away', () => {
  const h = home()
  const script = join(ROOT, '..', 'install.sh')
  const out = execFileSync('sh', [script, '--yes'], { env: h.env, encoding: 'utf8' })
  assert.match(out, /tmux-workspace/)
  assert.equal(readlinkSync(h.link), CLI)
  execFileSync('sh', [script, '--undo'], { env: h.env, encoding: 'utf8' })
  assert.equal(existsSync(h.link), false)
})
