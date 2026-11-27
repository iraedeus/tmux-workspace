// The workspace config: how the panes look and which blocks there are, read
// from TOML and checked, so a typo is an error naming the key and not a block
// that quietly does nothing.

import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { parseToml } from './toml.ts'
import type { TomlTable, TomlValue } from './toml.ts'

export const PLACES = ['right', 'left', 'top', 'bottom', 'float', 'modal'] as const
export type Place = (typeof PLACES)[number]

export const ANCHORS = ['top-right', 'bottom-right', 'bottom-left', 'top-left', 'centre'] as const
export type Anchor = (typeof ANCHORS)[number]

/** What tmux draws pane borders with; it has no rounded corners for panes. */
export const BORDERS = ['single', 'double', 'heavy', 'simple'] as const
/** Menu borders may be rounded. */
export const MENU_BORDERS = ['single', 'rounded', 'double', 'heavy', 'simple', 'padded', 'none'] as const

/** Events a block can show on: a background command started, Claude ran git. */
export const EVENTS = ['task', 'git'] as const

/** Keys the menu keeps for itself. */
export const MENU_KEYS = ['x', 'm', 's', 'r', 'q']

export type Size = { value: number; isPercent: boolean }

export type Block = {
  name: string
  cmd: string
  title: string
  key?: string
  place: Place
  /** A split's width (left, right) or height (top, bottom). */
  size: Size
  /** A floating or modal pane's box, borders included. */
  width: Size
  height: Size
  anchor: Anchor
  marginX: number
  marginY: number
  show: string[]
}

export type Look = {
  /** The key after the prefix that opens the menu. */
  key: string
  /** Pane titles in the top border of every pane. */
  titles: boolean
  border: string
  active: string
  inactive: string
  menuBorder: string
}

export type Config = { look: Look; blocks: Block[] }

export class ConfigError extends Error {}

const LOOK_KEYS = ['key', 'titles', 'border', 'active', 'inactive', 'menu_border']
const BLOCK_KEYS = ['name', 'cmd', 'title', 'key', 'place', 'size', 'width', 'height', 'anchor', 'margin_x', 'margin_y', 'show']

function fail(where: string, message: string): never {
  throw new ConfigError(`${where}: ${message}`)
}

function str(where: string, v: TomlValue | undefined, fallback?: string): string {
  if (v === undefined) {
    if (fallback !== undefined) return fallback
    return fail(where, 'is missing')
  }
  if (typeof v !== 'string') return fail(where, 'must be a string')
  return v
}

function oneOf<T extends string>(where: string, v: TomlValue | undefined, allowed: readonly T[], fallback: T): T {
  const s = str(where, v, fallback)
  if (!(allowed as readonly string[]).includes(s)) fail(where, `must be one of ${allowed.join(', ')}`)
  return s as T
}

export function parseSize(where: string, v: TomlValue | undefined, fallback: string): Size {
  const raw = v === undefined ? fallback : v
  if (typeof raw === 'number' && Number.isInteger(raw) && raw > 0) return { value: raw, isPercent: false }
  if (typeof raw === 'string') {
    const m = /^(\d+)(%?)$/.exec(raw.trim())
    if (m !== null && Number(m[1]) > 0 && (m[2] === '' || Number(m[1]) <= 100)) {
      return { value: Number(m[1]), isPercent: m[2] === '%' }
    }
  }
  return fail(where, 'must be a number of cells or a percentage such as "35%"')
}

function count(where: string, v: TomlValue | undefined, fallback: number): number {
  if (v === undefined) return fallback
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) fail(where, 'must be a whole number')
  return v
}

function unknownKeys(where: string, table: TomlTable, known: string[]): void {
  for (const k of Object.keys(table)) {
    if (!known.includes(k)) fail(`${where}.${k}`, `is not a setting (known: ${known.join(', ')})`)
  }
}

function asTable(where: string, v: TomlValue | undefined): TomlTable {
  if (v === undefined) return {}
  if (typeof v !== 'object' || Array.isArray(v)) fail(where, 'must be a table')
  return v as TomlTable
}

export function parseConfig(text: string): Config {
  const doc = parseToml(text)
  unknownKeys('config', doc, ['workspace', 'block'])
  const ws = asTable('[workspace]', doc.workspace)
  unknownKeys('[workspace]', ws, LOOK_KEYS)
  const look: Look = {
    key: str('[workspace].key', ws.key, 'W'),
    titles: ws.titles === undefined ? true : ws.titles === true,
    border: oneOf('[workspace].border', ws.border, BORDERS, 'single'),
    active: str('[workspace].active', ws.active, 'green'),
    inactive: str('[workspace].inactive', ws.inactive, 'brightblack'),
    menuBorder: oneOf('[workspace].menu_border', ws.menu_border, MENU_BORDERS, 'rounded'),
  }
  if (ws.titles !== undefined && typeof ws.titles !== 'boolean') fail('[workspace].titles', 'must be true or false')
  if (look.key.length !== 1) fail('[workspace].key', 'must be one key, such as "W"')

  const raw = doc.block ?? []
  if (!Array.isArray(raw)) fail('block', 'must be written [[block]]')
  const blocks: Block[] = []
  raw.forEach((entry, i) => {
    const t = asTable(`[[block]] ${i + 1}`, entry)
    const name = str(`[[block]] ${i + 1}.name`, t.name)
    const where = `[[block]] "${name}"`
    unknownKeys(where, t, BLOCK_KEYS)
    if (!/^[A-Za-z0-9_-]+$/.test(name)) fail(`${where}.name`, 'may hold letters, digits, - and _ only')
    if (blocks.some(b => b.name === name)) fail(`${where}.name`, 'is used by two blocks')
    const key = t.key === undefined ? undefined : str(`${where}.key`, t.key)
    if (key !== undefined) {
      if (!/^[a-z0-9]$/.test(key)) fail(`${where}.key`, 'must be one lowercase letter or digit')
      if (MENU_KEYS.includes(key)) fail(`${where}.key`, `is the menu's own (${MENU_KEYS.join(', ')})`)
      if (blocks.some(b => b.key === key)) fail(`${where}.key`, `is taken by another block`)
    }
    const showRaw = t.show ?? []
    const show = (Array.isArray(showRaw) ? showRaw : [showRaw]).map(s => {
      if (typeof s !== 'string' || !(EVENTS as readonly string[]).includes(s)) {
        fail(`${where}.show`, `lists events, of ${EVENTS.join(', ')}`)
      }
      return s
    })
    blocks.push({
      name,
      cmd: str(`${where}.cmd`, t.cmd),
      title: str(`${where}.title`, t.title, name),
      ...(key === undefined ? {} : { key }),
      place: oneOf(`${where}.place`, t.place, PLACES, 'right'),
      size: parseSize(`${where}.size`, t.size, '35%'),
      width: parseSize(`${where}.width`, t.width, '50%'),
      height: parseSize(`${where}.height`, t.height, '40%'),
      anchor: oneOf(`${where}.anchor`, t.anchor, ANCHORS, 'top-right'),
      marginX: count(`${where}.margin_x`, t.margin_x, 1),
      marginY: count(`${where}.margin_y`, t.margin_y, 1),
      show,
    })
  })
  return { look, blocks }
}

/** The tmux-workspace folder, which holds the default config. */
export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

export const DEFAULT_CONFIG = join(ROOT, 'config.default.toml')

/** Where the person's config lives: $TMUX_WORKSPACE_CONFIG, else the XDG place. */
export function userConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  if (env.TMUX_WORKSPACE_CONFIG) return env.TMUX_WORKSPACE_CONFIG
  const base = env.XDG_CONFIG_HOME || join(homedir(), '.config')
  return join(base, 'tmux-workspace', 'config.toml')
}

/** The config in force: the person's if there is one, else the default. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): { config: Config; path: string } {
  const user = userConfigPath(env)
  const path = existsSync(user) ? user : DEFAULT_CONFIG
  try {
    return { config: parseConfig(readFileSync(path, 'utf8')), path }
  } catch (err) {
    throw new ConfigError(`${path}: ${err instanceof Error ? err.message : String(err)}`)
  }
}
