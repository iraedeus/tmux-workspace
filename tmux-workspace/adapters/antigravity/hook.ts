// agy runs this on the hooks `adapter install antigravity` adds, with the
// event as its argument: it reads the call on stdin and does it in the
// workspace. It never fails agy: its stdout is the JSON agy expects back
// (nothing asked for, a Stop let through), what went wrong goes to stderr,
// and it exits 0. Each call leaves a line in hook.log. The wrapper (hook)
// answers agy itself and runs this apart, with --answered: then it prints
// nothing.
//
//   hook.ts [--answered] <SessionStart|PostToolUse|Stop>   < call.json

import { run } from '../../src/cli.ts'
import { runner } from '../../src/tmux.ts'
import type { Tmux } from '../../src/tmux.ts'
import { detachAfter } from '../lib/detachAfter.ts'
import { agentPid, callFields, findPane, hookLog, readStdin, stateDirOf } from '../lib/hookIo.ts'
import { folderOf, isAgyTui, whatToDo } from './antigravity.ts'
import type { AgyCall } from './antigravity.ts'

const dirOf = (env: NodeJS.ProcessEnv) => stateDirOf(env, 'antigravity')

/** What agy reads back: Stop needs a decision, anything but "continue" lets the turn end. */
export function reply(event: string): string {
  return event === 'Stop' ? '{"decision":"stop"}' : '{}'
}

/** Does a hook call, and logs it: event, pane and how it was found, what was done, ms, any error. */
export function handle(event: string, call: AgyCall, env: NodeJS.ProcessEnv = process.env, tmux?: Tmux): void {
  const start = Date.now()
  const action = whatToDo(event, call)
  let found = '-'
  let note = ''
  try {
    if (action.kind === 'nothing') return
    const cwd = folderOf(call)
    const { place, by } = findPane({ env, dir: dirOf(env), session: call.conversationId ?? '', cwd, isStart: action.kind === 'attach', isTui: isAgyTui })
    found = `${place?.pane ?? 'none'} by ${by}`
    // Not in tmux: no workspace to tell.
    if (place === null) return
    const own = { ...env, TMUX: place.tmux }
    const t = tmux ?? runner(own)
    if (action.kind === 'event') {
      run(['event', action.name, '--main', place.pane], t)
      return
    }
    run(['attach', '--main', place.pane, '--agent', 'antigravity'], t)
    // No end of session from agy: detach once agy itself ends.
    const pid = agentPid(cwd, isAgyTui, env)
    if (pid === null) note = ' (no agy process to wait for)'
    else detachAfter(pid, place.pane, tmux === undefined ? own : env)
  } catch (err) {
    note = ` error: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`
    throw err
  } finally {
    const what = action.kind === 'event' ? `event ${action.name}` : action.kind
    const tool = call.toolCall?.name === undefined ? '' : ` ${call.toolCall.name}`
    hookLog(dirOf(env), `${new Date(start).toISOString()} ${event || call.hookEventName || '?'}${tool}${callFields(call)} pane ${found} -> ${what} ${Date.now() - start}ms${note}`)
  }
}

if (import.meta.main) {
  // --answered: the wrapper has answered agy already (hook, sh), and this runs apart.
  const isAnswered = process.argv[2] === '--answered'
  const event = process.argv[isAnswered ? 3 : 2] ?? ''
  readStdin(input => {
    try {
      handle(event, JSON.parse(input.replace(/^﻿/, '')) as AgyCall)
    } catch (err) {
      process.stderr.write(`tmux-workspace (antigravity hook): ${err instanceof Error ? err.message.split('\n')[0] : String(err)}\n`)
    }
    if (!isAnswered) process.stdout.write(`${reply(event)}\n`)
  })
}
