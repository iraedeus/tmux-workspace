import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import { isGitChange, watchGit } from '../src/gitWatch.ts'

const dir = mkdtempSync(join(tmpdir(), 'tmux-workspace-git-'))
after(() => rmSync(dir, { recursive: true, force: true }))

const git = (...args: string[]) =>
  execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { stdio: 'ignore' })

test('what in .git is a change: HEAD, the index, refs; not locks, objects or logs', () => {
  for (const f of ['HEAD', 'index', 'ORIG_HEAD', 'MERGE_HEAD', 'FETCH_HEAD', 'packed-refs', 'refs/heads/main', 'refs/tags/v1', 'refs/remotes/origin/main', null]) {
    assert.equal(isGitChange(f), true, String(f))
  }
  for (const f of ['index.lock', 'refs/heads/main.lock', 'objects/ab/cdef', 'objects/pack/x.pack', 'logs/HEAD', 'logs/refs/heads/main', 'COMMIT_EDITMSG', 'config']) {
    assert.equal(isGitChange(f), false, f)
  }
})

test('outside a repository there is nothing to watch', () => {
  assert.equal(watchGit(tmpdir(), () => undefined), null)
})

test('a commit is one change, after the burst of files it writes settles', async () => {
  git('init', '-q', '-b', 'main')
  let changes = 0
  const watcher = watchGit(dir, () => changes++, { settleMs: 150 })
  assert.ok(watcher !== null)
  try {
    writeFileSync(join(dir, 'a.txt'), 'a\n')
    git('add', 'a.txt')
    git('commit', '-q', '-m', 'a')
    await new Promise(r => setTimeout(r, 600))
    assert.equal(changes, 1)
    git('branch', 'other')
    await new Promise(r => setTimeout(r, 600))
    assert.equal(changes, 2)
  } finally {
    watcher.close()
  }
})
