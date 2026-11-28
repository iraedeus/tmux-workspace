// `watch`: the server's events as JSON lines on stdout, for --main's pane
// only when given, from now or (--since start) from what the file holds;
// it lasts until stdout is closed or the process is ended. `watch --path`
// says where the file is, and goes.

import { watchEvents } from '../events.ts'
import { serverEvents } from '../notify.ts'
import type { Handler } from './command.ts'

export const watch: Handler = (a, { t }) => {
  // Before the config: a plugin finds the file even while the config is broken.
  if (a.path) return serverEvents(t)
  return {
    lasts: () => {
      const path = serverEvents(t)
      return new Promise<number>(() => {
        const w = watchEvents(path, { since: a.since, ...(a.main === undefined ? {} : { main: a.main }) }, r => {
          process.stdout.write(`${JSON.stringify(r)}\n`)
        })
        process.stdout.on('error', () => {
          w.stop()
          process.exit(0)
        })
      })
    },
  }
}
