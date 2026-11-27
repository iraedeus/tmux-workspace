// `$.workspace` as bg-log calls it. The workspace mod adds the noun and its
// contract declares it; bg-log only calls it, inside a try, so the noun's type
// lives here and not in bg-log's own contract.

import type { BgLogWorkspaceSize, BgLogWorkspaceSpan } from '../types'

/**
 * The part of the workspace mod's protocol bg-log speaks: the workspace mod
 * adds it to `$` and owns its values; without that mod a call throws.
 */
type BgLogWorkspace = {
  publish: (e: {
    id: string
    title: string
    lines: BgLogWorkspaceSpan[][]
    badge?: BgLogWorkspaceSpan[]
    keys?: { key: string; label: string }[]
    order?: number
    weight?: number
    maxRows?: number
  }) => Promise<{ size: BgLogWorkspaceSize | null }>
  remove: (e: { id: string }) => Promise<{ isRemoved: boolean }>
}

declare module 'claude-code' {
  interface EngineInterface {
    workspace: BgLogWorkspace
  }
}
