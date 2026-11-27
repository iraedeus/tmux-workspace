// The whole log of one background command in less, following its end while
// it runs (Ctrl+C stops following, q closes). /bg-log opens it in a popup.
//
//   view.ts --file <output file>

import { spawnSync } from 'node:child_process'

import { arg } from './kit'

const file = arg('file') ?? ''
// -L: no LESSOPEN preprocessor. Through one (Fedora sets
// LESSOPEN="||lesspipe.sh %s") less reads the log from a pipe, and +F then
// shows only "...skipping..." instead of following the file.
spawnSync('less', ['-L', '-R', '+F', '--', file], { stdio: 'inherit' })
