import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { WorkspaceKey, WorkspaceLine, WorkspaceSize, WorkspaceWindow } from '../types'
import {
  allot,
  arrange,
  bandLine,
  body,
  bottomBorder,
  boxRow,
  floatRows,
  floatWidth,
  KEYS_KEY,
  moveDown,
  ordered,
  SIDES,
  topBorder,
  widthOf,
} from './layout'
import { sameSizes, withWindow, without } from './protocol'

const PANE = 'workspace'
/** The body columns asked of the dock; it gives at most 45% of the terminal. */
const PANE_COLUMNS = 72

const windowsRef = { plugin: 'workspace', key: 'windows' } as const
const sizesRef = { plugin: 'workspace', key: 'sizes' } as const

const windowsAtom = atom({ plugin: 'workspace', key: 'windows' } as const, {} as Record<string, WorkspaceWindow>)
const pressAtom = atom({ plugin: 'workspace', key: 'press' } as const, null as { seq: number; window: string; key: string } | null)
const focusAtom = atom({ plugin: 'workspace', key: 'focus' } as const, null as string | null)
const zoomAtom = atom({ plugin: 'workspace', key: 'zoom' } as const, null as string | null)
const helpAtom = atom({ plugin: 'workspace', key: 'help' } as const, false)
const floatingAtom = atom({ plugin: 'workspace', key: 'floating' } as const, [] as string[])
const orderAtom = atom({ plugin: 'workspace', key: 'order' } as const, [] as string[])
const isOpenAtom = atom({ plugin: 'workspace', key: 'isOpen' } as const, false)

type $T = EngineInterface

// Module variables start over on a hot reload; the noun reads the stored
// values back on its first call.
let windows: Record<string, WorkspaceWindow> | null = null
let sizes: Record<string, WorkspaceSize> | null = null

/**
 * Tells the windows the size they are drawn at. A drawing never writes, so
 * the write waits for the next tick; the noun answers the new sizes at once.
 */
function syncSizes($: $T, drawn: Record<string, WorkspaceSize>): void {
  // The pane sizes the docked windows, the float the floating ones.
  const next = { ...(sizes ?? {}), ...drawn }
  if (sizes !== null && sameSizes(sizes, next)) return
  sizes = next
  try {
    $.clock.after(0, () => {
      void $.state.set(sizesRef, next).catch(() => undefined)
    })
  } catch {
    // The windows learn the size from the noun's answers instead.
  }
}

/** The windows as the person arranged them. */
async function arranged($: $T): Promise<WorkspaceWindow[]> {
  return arrange(ordered(await read($, windowsAtom)), await read($, orderAtom))
}

async function focusNext($: $T): Promise<void> {
  const list = await arranged($)
  if (list.length === 0) return
  const focusId = await read($, focusAtom)
  const at = list.findIndex(w => w.id === focusId)
  const next = list[(Math.max(0, at) + 1) % list.length]
  if (next !== undefined) await focus($, next.id)
}

async function focus($: $T, id: string): Promise<void> {
  await update($, focusAtom, () => id)
  await update($, helpAtom, () => false)
}

async function isPaneUp($: $T): Promise<boolean> {
  return (await $.ui.panes()).some(p => p.id === PANE)
}

async function openPane($: $T) {
  // Transparent: the terminal's own background, not Claude Code's fill.
  return $.ui.open({ id: PANE, title: 'workspace', columns: PANE_COLUMNS, backgroundColor: 'transparent', focus: true })
}

export const register: Register = on => {
  on('engine.create', async ($, e, next) => {
    const beneath = await next(e)
    const workspace = {
      publish: async (w: WorkspaceWindow) => {
        if (windows === null) windows = (await beneath.state.get(windowsRef)).value ?? {}
        if (sizes === null) sizes = (await beneath.state.get(sizesRef)).value ?? {}
        const updated = withWindow(windows, w)
        if (updated === null) return { size: null }
        windows = updated
        await beneath.state.set(windowsRef, windows)
        return { size: sizes[w.id] ?? null }
      },
      remove: async (r: { id: string }) => {
        if (windows === null) windows = (await beneath.state.get(windowsRef)).value ?? {}
        const updated = without(windows, r.id)
        if (updated === null) return { isRemoved: false }
        windows = updated
        await beneath.state.set(windowsRef, windows)
        return { isRemoved: true }
      },
    }
    return { ...beneath, workspace }
  })

  on('session.start', async ($, e, next) => {
    // A reload finds the pane as it was; a new session, closed.
    await update($, isOpenAtom, () => false)
    void isPaneUp($).then(isUp => (isUp ? update($, isOpenAtom, () => true) : undefined)).catch(() => undefined)
    await $.command.register({
      name: 'ws',
      description: 'Show or hide the workspace: the windows of git-map, bg-log and other mods, tiled in one pane',
    })
    return next(e)
  })

  on('command.run', { command: 'ws' }, async ($, e) => {
    if (await isPaneUp($)) {
      await $.ui.close({ id: PANE })
      await update($, isOpenAtom, () => false)
      return {}
    }
    const opened = await openPane($)
    await update($, isOpenAtom, () => opened.isPlaced)
    if (!opened.isPlaced) return { text: `The workspace waits for room: ${opened.reason}` }
    if (!e.presentation.isFullscreen) {
      return { text: 'The workspace opened above the prompt; in the fullscreen layout it docks beside the transcript.' }
    }
    return {}
  })

  on('ui.close', async ($, e, next) => {
    const result = await next(e)
    if (e.id === PANE) await update($, isOpenAtom, () => false)
    return result
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const list = await arranged($)
    if (list.length === 0) {
      return (
        <Text dimColor>
          No windows yet. Mods that speak the workspace protocol (git-map, bg-log) show theirs here.
        </Text>
      )
    }
    const focusId = await read($, focusAtom)
    const zoom = await read($, zoomAtom)
    const isHelp = await read($, helpAtom)
    const at = Math.max(0, list.findIndex(w => w.id === focusId))
    const focused = list[at]
    const columns = e.props.bodyColumns
    const floating = new Set(await read($, floatingAtom))
    const rows = allot(list, e.props.scroll.bodyRows, zoom, floating)
    syncSizes(
      $,
      Object.fromEntries(
        list.flatMap((w, i) => (floating.has(w.id) ? [] : [[w.id, { columns: columns - SIDES, rows: rows[i] ?? 0 }]])),
      ),
    )

    const onKey = async (k: WorkspaceKey) => {
      if (k.key === 'w') return focusNext($)
      if (k.key === 'h') return update($, helpAtom, h => !h)
      if (k.key === 'x' && focused !== undefined) {
        const id = focused.id
        return update($, floatingAtom, f => ((f ?? []).includes(id) ? (f ?? []).filter(x => x !== id) : [...(f ?? []), id]))
      }
      if (k.key === 'm' && focused !== undefined) {
        const ids = moveDown(
          list.map(w => w.id),
          focused.id,
        )
        return update($, orderAtom, () => ids)
      }
      if (k.key === 'f') {
        const id = focused?.id ?? null
        return update($, zoomAtom, z => (z === null && id !== null ? id : null))
      }
      if (focused === undefined) return
      await update($, pressAtom, p => ({ seq: (p?.seq ?? 0) + 1, window: focused.id, key: k.key }))
    }
    const keyButton = (k: WorkspaceKey, prefix: string) => (
      <Button key={`${prefix}-${k.key}`} hotkey={k.key} plain dimColor onPress={() => onKey(k)}>
        {k.label}
      </Button>
    )
    const spans = (line: WorkspaceLine) =>
      line.map(s => (
        <Text {...(s.c === undefined ? {} : { color: s.c })} bold={s.b === 1} dimColor={s.d === 1} inverse={s.i === 1}>
          {s.t}
        </Text>
      ))

    const box = (w: WorkspaceWindow, i: number) => {
      const isFocused = i === at
      const isFloating = floating.has(w.id)
      const color = isFocused ? 'green' : 'gray'
      const room = rows[i] ?? 0
      // A floating window keeps its folded box here, marked ⇱, to reach its keys.
      const shown = isFloating ? { ...w, title: `${w.title} ⇱` } : w
      const top = (
        <Button key={`window-${w.id}`} plain onPress={() => focus($, w.id)}>
          {spans(topBorder(shown, isFocused, columns))}
        </Button>
      )
      // `h` lists every key of the focused window, and the workspace's, in its box.
      const listed = [
        ...(w.keys ?? []),
        { key: 'w', label: 'next window' },
        { key: 'f', label: zoom === null ? 'zoom' : 'unzoom' },
        { key: 'm', label: 'move down' },
        { key: 'x', label: isFloating ? 'dock' : 'float' },
      ]
      const isListing = isFocused && isHelp
      const keyRows = isListing
        ? listed.slice(0, room).map(k => (
            <Box flexDirection="row">
              <Text color={color}>{'│ '}</Text>
              {keyButton(k, 'help')}
              <Text color={color}>{`${' '.repeat(Math.max(0, columns - SIDES - 3 - widthOf(k.label)))} │`}</Text>
            </Box>
          ))
        : []
      // Under the key list the box is blank; otherwise it holds the window's lines.
      const lines = body(isListing ? { ...w, lines: [] } : w, room - keyRows.length)
      const bottom = bottomBorder(w.keys ?? [], isFocused, columns, [
        { key: 'x', label: isFloating ? 'dock' : 'float' },
        KEYS_KEY,
      ])
      return [
        top,
        ...keyRows,
        ...lines.map(line => <Text wrap="truncate-end">{spans(boxRow(line, columns, isFocused))}</Text>),
        <Box flexDirection="row">
          <Text color={color}>{'╰─'}</Text>
          {bottom.keys.flatMap(k => [<Text> </Text>, keyButton(k, 'key')])}
          <Text color={color}>{`${bottom.keys.length > 0 ? ' ' : '─'}${'─'.repeat(bottom.fill)}╯`}</Text>
        </Box>,
      ]
    }
    return <Box flexDirection="column">{list.flatMap(box)}</Box>
  })

  // Floating windows: boxes over the transcript, stacked up from the prompt's
  // right end. They never have the keys; their folded box in the pane does.
  on('ui.render', { component: 'BesidePrompt' }, async ($, e, next) => {
    // The float's room is a strip at the right edge, the dock's while the pane
    // is open: the floating windows live in the pane then, folded.
    if (await read($, isOpenAtom)) return next(e)
    const floating = await read($, floatingAtom)
    const floats = (await arranged($)).filter(w => floating.includes(w.id))
    const width = floatWidth(e.props.floatColumns)
    if (floats.length === 0 || width < 10) return next(e)
    const rows = floatRows(floats, e.props.floatRows)
    syncSizes($, Object.fromEntries(floats.map((w, i) => [w.id, { columns: width - SIDES, rows: rows[i] ?? 0 }])))
    const { Box, Text } = $.ui.resolve(e)
    const spans = (line: WorkspaceLine) =>
      line.map(s => (
        <Text {...(s.c === undefined ? {} : { color: s.c })} bold={s.b === 1} dimColor={s.d === 1} inverse={s.i === 1}>
          {s.t}
        </Text>
      ))
    const tree = floats.flatMap((w, i) => [
      <Text>{spans(topBorder(w, false, width))}</Text>,
      ...body(w, rows[i] ?? 0).map(line => <Text>{spans(boxRow(line, width, false))}</Text>),
      <Text color="gray">{`╰${'─'.repeat(Math.max(0, width - 2))}╯`}</Text>,
    ])
    return (
      <Box width={0}>
        <Box position="absolute" anchor="above" right={0} width={width} flexDirection="column">
          {tree}
        </Box>
      </Box>
    )
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const line = bandLine(await arranged($))
    if (line === null) return next(e)
    const { Text } = $.ui.resolve(e)
    return (
      <Text wrap="truncate-end">
        {line.map(s => (
          <Text {...(s.c === undefined ? {} : { color: s.c })} bold={s.b === 1} dimColor={s.d === 1} inverse={s.i === 1}>
            {s.t}
          </Text>
        ))}
      </Text>
    )
  })
}
