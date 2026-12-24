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
 * The line's points at one grain: pushes two seconds apart averaged into ten
 * seconds, beside the hub's minute buckets that fill what came before. At their
 * own grain the live pushes drew a jagged fringe at the right edge of an
 * otherwise smooth line.
 */
const GRAIN = 10_000
function evenGrain(history: Sample[]): Sample[] {
  const out: Sample[] = []
  let bin: (Sample & { key: number; n: number }) | null = null
  const flush = () => {
    if (bin) out.push({ at: bin.at / bin.n, rx: bin.rx / bin.n, tx: bin.tx / bin.n })
    bin = null
  }
  for (let i = 0; i < history.length; i++) {
    const s = history[i]
    const next = history[i + 1]
    const prev = history[i - 1]
    // A minute bucket (no neighbour within half a minute) stands on its own.
    const coarse = (!prev || s.at - prev.at > 30_000) && (!next || next.at - s.at > 30_000)
    if (coarse) {
      flush()
      out.push(s)
      continue
    }
    const key = Math.floor(s.at / GRAIN)
    if (bin && bin.key !== key) flush()
    bin ??= { key, at: 0, rx: 0, tx: 0, n: 0 }
    bin.at += s.at
    bin.rx += s.rx
    bin.tx += s.tx
    bin.n++
  }
  flush()
  return out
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

/** The last `span` ms of `history`, or null while there are not two points to draw a line between. */
export function wake(history: Sample[], span: number): Wake | null {
  const even = evenGrain(history)
  if (even.length < 2) return null
  // On a time axis: the newest at the right edge, `span` back at the left. A
  // history shorter than that starts part-way across rather than stretching a
  // few seconds over the whole width.
  const end = even[even.length - 1].at
  const kept = lineFrom(even, end - span)
  const top = kept.reduce((hi, s) => Math.max(hi, s.rx, s.tx), 1)
  const across = (at: number) => round2(100 - ((end - at) / span) * 100)
  const side = (pick: (s: Sample) => number, away: 1 | -1): WakeSide => {
    const points = kept.map((s): Point => [across(s.at), round2(WATER + away * (pick(s) / top) * REACH)])
    const line = curve(points)
    const now = points[points.length - 1]
    return { line, area: `${line} L${now[0]},${WATER} L${points[0][0]},${WATER} Z`, now }
  }
  // Of the readings themselves: a mean of five would say less than the figure
  // above the line showed at that moment.
  const seen = history.filter((s) => s.at >= end - span)
  return {
    up: side((s) => s.tx, -1),
    down: side((s) => s.rx, 1),
    from: across(kept[0].at),
    peak: { rx: Math.max(...seen.map((s) => s.rx)), tx: Math.max(...seen.map((s) => s.tx)) },
  }
}
