// The adapters tmux-workspace comes with, in the order doctor reports them.
// The entry point (cli/main.ts) hands this list to the core; a new adapter
// is a folder with its adapter.ts and a line here (docs/adapters.md).

import type { Adapter } from '../src/kit.ts'
import { antigravity } from './antigravity/adapter.ts'
import { claudeCode } from './claude-code/adapter.ts'
import { codex } from './codex/adapter.ts'

export const ADAPTERS: readonly Adapter[] = [claudeCode, codex, antigravity]
