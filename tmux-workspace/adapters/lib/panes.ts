// Which tmux pane an agent runs in, for a hook its CLI starts: pure, over a
// picture of the processes. The agent's CLI may run the hook itself (then an
// ancestor of the hook is in the pane) or from a daemon apart from any pane
// (then the agent's TUI is found by the folder it works in).

/**
 * A process, as much as finding the agent's pane needs: its parent, its
 * command line, its folder, when it started, and the TMUX and TMUX_PANE of
 * its environment.
 */
export type Proc = { pid: number; ppid: number; args: string[]; cwd: string; start: number; tmux?: string; pane?: string }

/** Where a process runs in tmux: the server (TMUX's value) and the pane. */
export type TmuxPlace = { tmux: string; pane: string }

/** The program a process runs: its command's last path part. */
export function nameOf(p: Proc): string {
  return (p.args[0] ?? '').split('/').pop() ?? ''
}

export function placeOf(p: Proc | undefined): TmuxPlace | null {
  return p?.tmux && p.pane ? { tmux: p.tmux, pane: p.pane } : null
}

/**
 * Whether a pane kept for a session still has the agent in it: a process
 * of the agent's TUI (`isTui`) whose tmux is that server and that pane. A
 * restarted tmux server numbers its panes again from %0, but its TMUX
 * (socket,pid,session) is another.
 */
export function isStillThere(place: TmuxPlace, procs: Iterable<Proc>, isTui: (p: Proc) => boolean): boolean {
  for (const p of procs) if (p.tmux === place.tmux && p.pane === place.pane && isTui(p)) return true
  return false
}

/** `pid` and its ancestors, nearest first; a loop in a broken process table ends. */
export function lineage(pid: number, procs: ReadonlyMap<number, Proc>): Proc[] {
  const out: Proc[] = []
  const seen = new Set<number>()
  for (let p = procs.get(pid); p !== undefined && !seen.has(p.pid); p = procs.get(p.ppid)) {
    seen.add(p.pid)
    out.push(p)
  }
  return out
}

/** The pane of the nearest of `pid` and its ancestors that runs in tmux. */
export function tmuxOfAncestors(pid: number, procs: ReadonlyMap<number, Proc>): TmuxPlace | null {
  for (const p of lineage(pid, procs)) {
    const place = placeOf(p)
    if (place !== null) return place
  }
  return null
}

/**
 * The agent's TUI working in `cwd`, in a pane. With several there, a session
 * just starting is the newest one's; any other call cannot tell them apart,
 * and gets none rather than the wrong one.
 */
export function pickTui(procs: Iterable<Proc>, cwd: string, isStart: boolean, isTui: (p: Proc) => boolean): Proc | null {
  const tuis = [...procs].filter(p => isTui(p) && p.cwd === cwd && placeOf(p) !== null)
  const panes = new Set(tuis.map(p => p.pane))
  if (panes.size === 1) return tuis[0] ?? null
  if (panes.size === 0 || !isStart) return null
  return tuis.reduce((a, b) => (b.start > a.start ? b : a))
}
