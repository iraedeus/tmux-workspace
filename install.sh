#!/bin/sh
# tmux-workspace from this clone: checks tmux and Node, then runs
# `tmux-workspace setup`, which asks before it changes anything.
#
#   ./install.sh          ask about each step
#   ./install.sh --yes    yes to every step
#   ./install.sh --undo   put back what setup did
set -e
here=$(cd "$(dirname "$0")" && pwd)

if ! command -v tmux >/dev/null 2>&1; then
  echo "install.sh: tmux 3.8 or newer is needed, and there is no tmux on PATH" >&2
  exit 1
fi
if ! command -v node >/dev/null 2>&1; then
  echo "install.sh: Node.js 22.6 or newer is needed, and there is no node on PATH" >&2
  exit 1
fi
if ! node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 6) ? 0 : 1)'; then
  echo "install.sh: Node.js $(node -v) is too old: tmux-workspace needs 22.6 or newer" >&2
  exit 1
fi

case "$1" in
  --undo) exec "$here/tmux-workspace/cli/tmux-workspace" setup --undo ;;
  *) exec "$here/tmux-workspace/cli/tmux-workspace" setup "$@" ;;
esac
