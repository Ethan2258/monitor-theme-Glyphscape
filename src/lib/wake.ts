/**
 * The fleet's throughput as a wake on still water, for the overview (Hero.tsx):
 * what goes out rises above the waterline, what comes in hangs below it, as the
 * two arrows point. One scale for both, so they compare by height; and as
 * neither can cross to the other's side, two lines of much the same rate never
 * tangle.
 *
 * Paths are in a box 100 by 100, the newest sample at its right edge.
 */

import { lineFrom } from "./api.ts"

type Sample = { at: number; rx: number; tx: number }
type Point = [number, number]
/** One side's line, the same filled to the water, and where it is now. */
export type WakeSide = { line: string; area: string; now: Point }
/** `from` is where across the box the lines begin. */
export type Wake = { up: WakeSide; down: WakeSide; from: number; peak: { rx: number; tx: number } }

/** The waterline's height in the box. */
export const WATER = 50
/** How far the highest rate stands from it: short of the box's edge by the line's own width. */
const REACH = 46

/**
 * One side's points at one grain: pushes two seconds apart averaged into ten
 * seconds, beside the hub's minute buckets that fill what came before. At their
 * own grain the live pushes drew a jagged fringe at the right edge of an
 * otherwise smooth line. Two readings stand as they are, being figures on the
 * page: the `highest`, in place of its ten seconds' mean, and the `newest`, after
 * the mean of those just before it.
 */
const GRAIN = 10_000
function evenGrain(run: Sample[], highest: Sample, newest: Sample): Sample[] {
  const bins: Sample[][] = []
  const its = (s: Sample) => Math.floor(s.at / GRAIN)
  run.forEach((s, i) => {
    if (i && s !== newest && its(s) === its(run[i - 1])) bins[bins.length - 1].push(s)
    else bins.push([s])
  })
  // One or two pushes that have just begun their ten seconds go with those
  // before, unless those are the hub's minute: two seconds from the newest, their
  // own point bent the line's end into a hook.
  const [before, begun, end] = bins.slice(-3)
  if (end?.[0] === newest && begun.length < 3 && its(begun[0]) - its(before[0]) === 1) {
    before.push(...begun)
    bins.splice(-2, 1)
  }
  return bins.map((bin) => {
    if (bin.includes(highest)) return highest
    const mean = (pick: (s: Sample) => number) => bin.reduce((sum, s) => sum + pick(s), 0) / bin.length
    return { at: mean((s) => s.at), rx: mean((s) => s.rx), tx: mean((s) => s.tx) }
  })
}

/**
 * This far apart, two readings have a minute between them that the hub does not
 * have either (`backfill`, api.ts), and no line. It leaves out those of its
 * minutes within half a minute of a push, so up to there none need be missing.
 */
const GAP = 120_000
function unbroken(history: Sample[]): Sample[][] {
  const runs: Sample[][] = []
  history.forEach((s, i) => {
    if (i && s.at - history[i - 1].at < GAP) runs[runs.length - 1].push(s)
    else runs.push([s])
  })
  return runs
}

const round2 = (n: number) => Math.round(n * 100) / 100

/**
 * Through every point, as a Catmull-Rom spline turned to cubic Béziers, its
 * tangents by the clock, as minutes stand beside pushes ten seconds apart. Each
 * control point is held between the two samples beside it, so the curve never
 * dips through the water or overshoots the peak.
 */
function curve(p: Point[]): string {
  let d = `M${p[0][0]},${p[0][1]}`
  /** The slope at point `i`: from the one before it to the one after. */
  const slope = (i: number) => {
    const a = p[Math.max(0, i - 1)], b = p[Math.min(p.length - 1, i + 1)]
    return b[0] > a[0] ? (b[1] - a[1]) / (b[0] - a[0]) : 0
  }
  for (let i = 0; i < p.length - 1; i++) {
    const [x1, y1] = p[i], [x2, y2] = p[i + 1]
    const third = (x2 - x1) / 3
    const held = (y: number) => round2(Math.min(Math.max(y1, y2), Math.max(Math.min(y1, y2), y)))
    d += ` C${round2(x1 + third)},${held(y1 + slope(i) * third)} ${round2(x2 - third)},${held(y2 - slope(i + 1) * third)} ${x2},${y2}`
  }
  return d
}

/** The last `span` ms of `history`, or null while no two readings in it have a line between them. */
export function wake(history: Sample[], span: number): Wake | null {
  if (history.length < 2) return null
  // On a time axis: the newest at the right edge, `span` back at the left. A
  // history shorter than that starts part-way across rather than stretching a
  // few seconds over the whole width.
  const newest = history[history.length - 1]
  const end = newest.at, start = end - span
  // The highest are readings themselves rather than means of five, which would
  // say less than the figure above the line showed at that moment.
  const seen = history.filter((s) => s.at >= start)
  const highest = (pick: (s: Sample) => number) => seen.reduce((hi, s) => (pick(s) > pick(hi) ? s : hi))
  const rx = highest((s) => s.rx), tx = highest((s) => s.tx)
  const top = Math.max(rx.rx, tx.tx, 1)
  const runs = unbroken(history)
  const side = (pick: (s: Sample) => number, hi: Sample, away: 1 | -1): WakeSide & { from: number } => {
    // Held to its highest in view: the point at the left edge, worked out between
    // two, can be most of a burst just before it.
    const point = (s: Sample): Point => [round2(100 - ((end - s.at) / span) * 100), round2(WATER + away * (Math.min(pick(s), pick(hi)) / top) * REACH)]
    const lines = runs.map((run) => lineFrom(evenGrain(run, hi, newest), start).map(point)).filter((p) => p.length > 1)
    const drawn = lines.map(curve)
    return {
      line: drawn.join(" "),
      area: lines.map((p, i) => `${drawn[i]} L${p[p.length - 1][0]},${WATER} L${p[0][0]},${WATER} Z`).join(" "),
      now: point(newest),
      from: lines.length ? lines[0][0][0] : 100,
    }
  }
  const up = side((s) => s.tx, tx, -1), down = side((s) => s.rx, rx, 1)
  if (!up.line) return null
  return { up, down, from: Math.min(up.from, down.from), peak: { rx: rx.rx, tx: tx.tx } }
}
