// The menu in its popup: reads the items the menu command left in `dir`,
// draws them, and on a choice writes its number to `dir`/chosen and leaves;
// the menu command runs it once the popup has closed.
//
//   node menuUi.ts <dir>
//
// Run by itself, not through the CLI: it loads the menu's view alone, so the
// popup comes up sooner.

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { menuInput, menuSize, renderMenu } from './menuView.ts'
import type { MenuItem, MenuState } from './menuView.ts'

export function runMenu(dir: string): void {
  const items = JSON.parse(readFileSync(join(dir, 'items.json'), 'utf8')) as MenuItem[]
  let state: MenuState = { selected: -1 }

  const draw = () => {
    const columns = process.stdout.columns ?? menuSize(items).columns
    process.stdout.write(`\x1b[H${renderMenu(items, state.selected, columns).join('\r\n')}`)
  }
  const leave = () => {
    process.stdout.write('\x1b[?1003l\x1b[?1006l\x1b[?25h')
    process.exit(0)
  }

  // Every motion, so the row under the pointer lights up; SGR for the rows.
  process.stdout.write('\x1b[?25l\x1b[?1003h\x1b[?1006h')
  process.stdin.setRawMode?.(true)
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', (data: string) => {
    state = menuInput(items, state, data)
    if (state.chosen !== undefined) {
      writeFileSync(join(dir, 'chosen'), String(state.chosen))
      leave()
    }
    if (state.isClosed === true) leave()
    draw()
  })
  process.stdout.on('resize', draw)
  draw()
}

if (import.meta.main) runMenu(process.argv[2] ?? '')
