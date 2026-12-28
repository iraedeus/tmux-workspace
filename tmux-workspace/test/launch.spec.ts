// launch: an agent started from a terminal goes into a session on the
// workspace's own tmux server; inside tmux, outside a terminal, or for a
// subcommand that is no session, it runs as it is.

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { ADAPTERS } from '../adapters/index.ts'
import { launchPlan } from '../src/launch.ts'
import { leftText, sessionCommands } from '../src/session.ts'
import { SOCKET, serverArgs, TMUX_CONF } from '../src/tmux.ts'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const CLI = join(ROOT, 'cli', 'tmux-workspace')
const dir = mkdtempSync(join(tmpdir(), 'ws-launch-'))
const sock = `launch-test-${process.pid}`
after(() => {
  try {
    execFileSync('tmux', ['-L', sock, 'kill-server'], { stdio: 'ignore' })
  } catch {
    // Never started.
  }
  rmSync(dir, { recursive: true, force: true })
})

const term = { inTmux: false, isTty: true, cwd: '/w', pid: 42, cli: CLI }

/** The panes on the test server, by `format`; none once the server is gone. */
function panesBy(format: string): string {
  try {
    return execFileSync('tmux', ['-L', sock, 'list-panes', '-a', '-F', format], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  } catch {
    return ''
  }
}

test('from a terminal, an agent it knows goes into a new session on the workspace\'s server, with its tmux config', () => {
  assert.equal(SOCKET, 'tmux-workspace')
  assert.deepEqual(launchPlan('codex', ['fix the tests'], term, {}, ADAPTERS), {
    kind: 'tmux',
    session: { socket: serverArgs({}), name: 'codex-42', cwd: '/w', env: ['-e', 'CLAUDE_CODE_TMUX_TRUECOLOR=1'], command: ['codex', 'fix the tests'] },
  })
  // The session's environment is every adapter's: another agent may get a window in it.
  const alone = launchPlan('codex', [], term, {}, ADAPTERS.filter(x => x.name === 'codex'))
  assert.deepEqual(alone.kind === 'tmux' ? alone.session.env : alone, [])
  assert.deepEqual(serverArgs({}), ['-L', 'tmux-workspace', '-f', TMUX_CONF])
  assert.deepEqual(serverArgs({ TMUX_WORKSPACE_SOCKET: 'other' }).slice(0, 2), ['-L', 'other'])
  assert.match(readFileSync(TMUX_CONF, 'utf8'), /set -g status off/)
})

test('inside tmux, or with no terminal, it runs as it is', () => {
  assert.deepEqual(launchPlan('codex', [], { ...term, inTmux: true }, {}, ADAPTERS), { kind: 'plain', argv: ['codex'] })
  assert.deepEqual(launchPlan('claude', ['hi'], { ...term, isTty: false }, {}, ADAPTERS), { kind: 'plain', argv: ['claude', 'hi'] })
})

test('a subcommand that is no session runs as it is, each agent its own', () => {
  const plain = (agent: string, args: string[]) => launchPlan(agent, args, term, {}, ADAPTERS).kind
  assert.equal(plain('codex', ['exec', 'hi']), 'plain')
  assert.equal(plain('codex', ['login']), 'plain')
  assert.equal(plain('codex', ['mcp', 'list']), 'plain')
  assert.equal(plain('codex', ['--version']), 'plain')
  assert.equal(plain('codex', ['resume']), 'tmux')
  assert.equal(plain('codex', ['-m', 'o3']), 'tmux')
  assert.equal(plain('claude', ['-p', 'hi']), 'plain')
  assert.equal(plain('claude', ['--model', 'x', '--print', 'hi']), 'plain')
  assert.equal(plain('claude', ['mcp', 'list']), 'plain')
  assert.equal(plain('claude', ['--continue']), 'tmux')
  assert.equal(plain('agy', ['-p', 'hi']), 'plain')
  assert.equal(plain('agy', ['acp']), 'plain')
  assert.equal(plain('agy', ['--continue']), 'tmux')
})

test('an agent with no adapter goes through run, which follows it and starts the session itself', () => {
  assert.deepEqual(launchPlan('aider', ['--model', 'sonnet'], term, {}, ADAPTERS), { kind: 'run', argv: [CLI, 'run', '--agent', 'aider', '--', 'aider', '--model', 'sonnet'] })
})

test('launch from a terminal starts the agent in a session on the server; a plain subcommand prints straight back', () => {
  const bin = join(dir, 'bin')
  mkdirSync(bin)
  writeFileSync(join(bin, 'codex'), `#!/bin/sh\necho "codex-ran $*"\n[ "$1" = exec ] || sleep 30\n`)
  chmodSync(join(bin, 'codex'), 0o755)
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}`, TMUX_WORKSPACE_SOCKET: sock, XDG_STATE_HOME: join(dir, 'state'), TERM: 'xterm-256color' }
  delete env.TMUX
  delete env.TMUX_PANE
  assert.equal(execFileSync(CLI, ['launch', 'codex', 'exec', 'hi'], { env, encoding: 'utf8' }).trim(), 'codex-ran exec hi')
  // From a terminal: a pseudo-terminal runs the launch; the server's panes are read while it is open.
  const py = `import os,pty,select,subprocess,sys,time\npid,fd=pty.fork()\nif pid==0: os.execvp(sys.argv[2],sys.argv[2:])\nout=''\nend=time.time()+5\nwhile time.time()<end and 'codex hello' not in out:\n  out=subprocess.run(['tmux','-L',sys.argv[1],'list-panes','-a','-F','#{session_name} #{pane_start_command}'],capture_output=True,text=True).stdout\n  r,_,_=select.select([fd],[],[],0.1)\n  if r:\n    try: os.read(fd,4096)\n    except OSError: pass\nprint(out)\n`
  const panes = execFileSync('python3', ['-I', '-c', py, sock, CLI, 'launch', 'codex', 'hello'], { env, encoding: 'utf8', timeout: 10_000 })
  assert.match(panes, /^codex-\d+ .*codex hello/m)
})

test("a session's commands: started detached at the terminal's size, its pane kept to save what it leaves, then attached", () => {
  const [start, attach] = sessionCommands({ socket: ['-L', 's'], name: 'codex-42', cwd: '/w', env: [], command: ['codex', 'a;'] }, [100, 30], '/k')
  assert.deepEqual(start?.slice(0, 36), [
    ...['-L', 's', 'new-session', '-d', '-s', 'codex-42', '-x', '100', '-y', '30', '-c', '/w', '-e', 'TMUX_WORKSPACE=1', '--', 'codex', 'a\\;', ';'],
    ...['set-option', '-p', '-t', 'codex-42', 'remain-on-exit', 'on', ';'],
    ...['set-option', '-p', '-t', 'codex-42', 'remain-on-exit-format', '', ';'],
    ...['set-hook', '-t', 'codex-42', 'pane-died'],
  ])
  assert.match(start?.[36] ?? '', /^run-shell ".*capture-pane .*> '?\/k\/screen'?.*pane_dead_status.*> '?\/k\/status'?.*kill-session/)
  assert.deepEqual(attach, ['-L', 's', 'attach-session', '-t', 'codex-42'])
  assert.equal(leftText('one\n\x1b[1mtwo\x1b[0m\n\x1b[0m  \n\n'), 'one\n\x1b[1mtwo\x1b[0m')
})

test('launch from a terminal: once the agent ends, what it printed is on the terminal, and its exit code is launch\'s', () => {
  const bin = join(dir, 'bin-end')
  mkdirSync(bin)
  writeFileSync(join(bin, 'codex'), `#!/bin/sh\necho "args: $*"\necho "Resume this session with: codex resume 42"\nexit 3\n`)
  chmodSync(join(bin, 'codex'), 0o755)
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}`, TMUX_WORKSPACE_SOCKET: sock, XDG_STATE_HOME: join(dir, 'state'), TERM: 'xterm-256color' }
  delete env.TMUX
  delete env.TMUX_PANE
  // A pseudo-terminal runs the launch to its end; it prints what the terminal got, then the exit code.
  const py = `import os,pty,sys\npid,fd=pty.fork()\nif pid==0: os.execvp(sys.argv[1],sys.argv[1:])\nout=b''\nwhile True:\n  try: b=os.read(fd,4096)\n  except OSError: break\n  if not b: break\n  out+=b\n_,st=os.waitpid(pid,0)\nsys.stdout.write(out.decode('utf8','replace'))\nsys.stdout.write('\\nEXIT %d' % os.waitstatus_to_exitcode(st))\n`
  const got = execFileSync('python3', ['-I', '-c', py, CLI, 'launch', 'codex', 'fix it;'], { env, encoding: 'utf8', timeout: 15_000 })
  // After tmux gave the terminal back (it leaves its screen with ?1049l): the agent's lines.
  // (An agent that ends this fast may be gone before tmux attaches at all.)
  const after = got.slice(Math.max(0, got.lastIndexOf('\x1b[?1049l')))
  assert.doesNotMatch(got, /can't find session/)
  assert.match(after, /args: fix it;/, got)
  assert.match(after, /Resume this session with: codex resume 42\x1b\[0m\r\n\nEXIT 3$/)
  assert.match(got, /EXIT 3$/)
  // Its session went with it: no dead pane is kept on the server.
  assert.doesNotMatch(panesBy('#{pane_dead}'), /^1$/m)
})

test('launch with a terminal tmux cannot use: it says so, and leaves no agent running out of sight', () => {
  const bin = join(dir, 'bin-noterm')
  mkdirSync(bin)
  writeFileSync(join(bin, 'codex'), '#!/bin/sh\nsleep 30\n')
  chmodSync(join(bin, 'codex'), 0o755)
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}`, TMUX_WORKSPACE_SOCKET: sock, XDG_STATE_HOME: join(dir, 'state'), TERM: 'dumb' }
  delete env.TMUX
  delete env.TMUX_PANE
  const py = `import os,pty,sys\npid,fd=pty.fork()\nif pid==0: os.execvp(sys.argv[1],sys.argv[1:])\nout=b''\nwhile True:\n  try: b=os.read(fd,4096)\n  except OSError: break\n  if not b: break\n  out+=b\n_,st=os.waitpid(pid,0)\nsys.stdout.write(out.decode('utf8','replace'))\nsys.stdout.write('\\nEXIT %d' % os.waitstatus_to_exitcode(st))\n`
  const got = execFileSync('python3', ['-I', '-c', py, CLI, 'launch', 'codex'], { env, encoding: 'utf8', timeout: 15_000 })
  assert.match(got, /open terminal failed/)
  assert.doesNotMatch(got, /EXIT 0$/)
  assert.doesNotMatch(panesBy('#{pane_start_command}'), /^codex$/m)
})

/**
 * Runs `argv` in a pseudo-terminal until session `<prefix>-<its pid>` has a
 * pane attached to the workspace (or one on which `ready` reads 1), then: `close` closes the terminal, `hup`
 * sends its processes a SIGHUP (what a shell does once its terminal closes),
 * `detach` detaches tmux's client. Answers the pid, the pane, and how it
 * ended: "EXIT <code>", or "RUNNING" after 10 s.
 */
function endTerminal(how: 'close' | 'hup' | 'detach', prefix: string, argv: string[], env: NodeJS.ProcessEnv, cwd: string, ready = '#{@ws-main}'): { pid: number; pane: string; end: string } {
  const py = [
    'import os,pty,select,signal,subprocess,sys,time',
    'how,sock,prefix,ready=sys.argv[1:5]',
    'pid,fd=pty.fork()',
    'if pid==0: os.execvp(sys.argv[5],sys.argv[5:])',
    "name='%s-%d' % (prefix,pid)",
    "pane=''",
    'end=time.time()+10',
    'while time.time()<end and pane==\'\':',
    "  out=subprocess.run(['tmux','-L',sock,'list-panes','-s','-t',name,'-F','#{pane_id} '+ready],capture_output=True,text=True).stdout",
    "  pane=next((l.split(' ')[0] for l in out.splitlines() if l.endswith(' 1')),'')",
    '  r,_,_=select.select([fd],[],[],0.1)',
    '  if r:',
    '    try: os.read(fd,4096)',
    '    except OSError: pass',
    "if how=='close': os.close(fd)",
    "elif how=='hup': os.killpg(pid,signal.SIGHUP)",
    "else: subprocess.run(['tmux','-L',sock,'detach-client','-s',name])",
    "state='RUNNING'",
    'end=time.time()+10',
    'while time.time()<end:',
    "  if how!='close':",
    '    r,_,_=select.select([fd],[],[],0.05)',
    '    if r:',
    '      try: os.read(fd,4096)',
    '      except OSError: pass',
    '  done,st=os.waitpid(pid,os.WNOHANG)',
    "  if done: state='EXIT %d' % os.waitstatus_to_exitcode(st); break",
    '  time.sleep(0.05)',
    "print('%d %s %s' % (pid,pane or '-',state))",
  ].join('\n')
  const out = execFileSync('python3', ['-I', '-c', py, how, sock, prefix, ready, ...argv], { env, cwd, encoding: 'utf8', timeout: 30_000 }).trim()
  const [pid = '', pane = '', ...end] = out.split(' ')
  return { pid: Number(pid), pane, end: end.join(' ') }
}

/** A launch's world: a codex that attaches its pane as its hooks would and waits, a folder to work in, a state folder of its own. */
function terminalWorld(name: string): { env: NodeJS.ProcessEnv; cwd: string; state: string } {
  const bin = join(dir, `bin-${name}`)
  const cwd = join(dir, `proj-${name}`)
  const state = join(dir, `state-${name}`)
  mkdirSync(bin)
  mkdirSync(cwd)
  writeFileSync(join(bin, 'codex'), `#!/bin/sh\n'${CLI}' attach --main "$TMUX_PANE" --agent codex >/dev/null 2>&1\n'${CLI}' show side --main "$TMUX_PANE" >/dev/null 2>&1\ntmux set-option -p -t "$TMUX_PANE" @test-ready 1\nexec sleep 30\n`)
  chmodSync(join(bin, 'codex'), 0o755)
  // One block, which the agent's session shows: a layout changed, for detach to remember.
  const config = join(dir, `config-${name}.toml`)
  writeFileSync(config, '[workspace]\ndefaults = false\n\n[[block]]\nname = "side"\ncmd = "sleep 600"\nkey = "a"\nplace = "right"\n')
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}`, TMUX_WORKSPACE_SOCKET: sock, XDG_STATE_HOME: state, TMUX_WORKSPACE_CONFIG: config, TERM: 'xterm-256color' }
  delete env.TMUX
  delete env.TMUX_PANE
  return { env, cwd, state }
}

/** The detach events the workspace wrote down in `state`, by pane. */
function detached(state: string): string[] {
  const events = join(state, 'tmux-workspace', 'events')
  if (!existsSync(events)) return []
  return readdirSync(events)
    .flatMap(f => readFileSync(join(events, f), 'utf8').split('\n'))
    .filter(l => l !== '')
    .map(l => JSON.parse(l) as { kind: string; main: string })
    .filter(r => r.kind === 'detach')
    .map(r => r.main)
}

const hasSession = (name: string) => {
  try {
    execFileSync('tmux', ['-L', sock, 'has-session', '-t', `=${name}`], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

for (const how of ['close', 'hup'] as const) {
  test(`closing the terminal (${how === 'close' ? 'the terminal goes' : "the shell's SIGHUP"}) detaches the agent's pane, so its layout is remembered, and ends its session`, () => {
    const { env, cwd, state } = terminalWorld(how)
    const got = endTerminal(how, 'codex', [CLI, 'launch', 'codex'], env, cwd, '#{@test-ready}')
    assert.notEqual(got.pane, '-', 'the agent attached')
    assert.equal(got.end, 'EXIT 129')
    assert.equal(hasSession(`codex-${got.pid}`), false)
    assert.deepEqual(detached(state), [got.pane])
    // The project's layout, side shown in the session: its folder's, as on the agent's own end.
    const projects = join(state, 'tmux-workspace', 'projects')
    const files = readdirSync(projects)
    assert.equal(files.length, 1)
    assert.match(readFileSync(join(projects, files[0] ?? ''), 'utf8'), /"block": "side"/)
  })
}

test('run outside tmux, its terminal closed: the same', () => {
  const { env, cwd, state } = terminalWorld('run')
  const got = endTerminal('close', 'sleeper', [CLI, 'run', '--agent', 'sleeper', '--no-git', '--', 'sleep', '30'], env, cwd)
  assert.notEqual(got.pane, '-', 'run attached')
  assert.equal(got.end, 'EXIT 129')
  assert.equal(hasSession(`sleeper-${got.pid}`), false)
  assert.deepEqual(detached(state), [got.pane])
})

test("a detach of tmux's own (prefix + d) leaves the session, its agent attached and running", () => {
  const { env, cwd, state } = terminalWorld('detach')
  const got = endTerminal('detach', 'codex', [CLI, 'launch', 'codex'], env, cwd)
  assert.equal(got.end, 'EXIT 0')
  assert.equal(hasSession(`codex-${got.pid}`), true)
  assert.match(panesBy('#{pane_id} #{@ws-main} #{pane_dead}'), new RegExp(`^${got.pane} 1 0$`, 'm'))
  assert.deepEqual(detached(state), [])
  execFileSync('tmux', ['-L', sock, 'kill-session', '-t', `=codex-${got.pid}`])
})
