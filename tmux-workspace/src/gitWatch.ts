// git.change from the repository itself, for agents that tell nothing: a
// watch on the .git folder, one change once the burst of files a git command
// writes has settled. Whatever ran git (the agent, a person, an editor) counts.

import { execFileSync } from 'node:child_process'
import { watch } from 'node:fs'
import type { FSWatcher } from 'node:fs'

/**
 * Whether a file in .git that changed (relative to it; null when the system
 * does not say) changes what git shows: HEAD, the index, refs. Locks come and
 * go within one command; objects and logs change with a ref anyway.
 */
export function isGitChange(file: string | null): boolean {
  if (file === null) return true
  const f = file.replaceAll('\\', '/')
  if (f.endsWith('.lock')) return false
  if (f.startsWith('refs/') || f === 'packed-refs' || f === 'index') return true
  return /^[A-Z_]*HEAD$/.test(f)
}

function gitDirs(cwd: string): string[] | null {
  try {
    const out = execFileSync('git', ['-C', cwd, 'rev-parse', '--absolute-git-dir', '--path-format=absolute', '--git-common-dir'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    // A worktree's own folder has its HEAD and index; the common one its refs.
    return [...new Set(out.split('\n').filter(l => l !== ''))]
  } catch {
    return null
  }
}

/**
 * Calls `onChange` after each git change in the repository `cwd` is in, once
 * `settleMs` pass without another; null when `cwd` is in no repository.
 */
export function watchGit(cwd: string, onChange: () => void, options: { settleMs?: number } = {}): { close: () => void } | null {
  const { settleMs = 300 } = options
  const dirs = gitDirs(cwd)
  if (dirs === null || dirs.length === 0) return null
  let timer: NodeJS.Timeout | undefined
  const watchers: FSWatcher[] = []
  const close = () => {
    clearTimeout(timer)
    for (const w of watchers) w.close()
  }
  for (const dir of dirs) {
    try {
      const w = watch(dir, { recursive: true }, (_, file) => {
        if (!isGitChange(file === null ? null : String(file))) return
        clearTimeout(timer)
        timer = setTimeout(onChange, settleMs)
      })
      // The folder went away (the repository was removed): nothing more to watch.
      w.on('error', () => w.close())
      watchers.push(w)
    } catch {
      // A folder that cannot be watched: the others still are.
    }
  }
  if (watchers.length === 0) return null
  return { close }
}
