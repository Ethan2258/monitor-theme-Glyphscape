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

/** `silent`: no reading, for a push that carried none of any node asked for. It says when now is, and nothing of the rate. */
type Sample = { at: number; rx: number; tx: number; silent?: boolean }
type Point = [number, number]
/** One side's line, the same filled to the water, and where it is now. */
export type WakeSide = { line: string; area: string; now: Point }
/** `from` is where across the box the lines begin, `to` where their first stretch ends; `gaps`, the stretches of it no line crosses, that one before them included; `live`, whether the newest reading is of now. */
export type Wake = { up: WakeSide; down: WakeSide; from: number; to: number; live: boolean; gaps: [number, number][]; peak: { rx: number; tx: number } }

/** The waterline's height in the box. */
export const WATER = 50
/** How far the highest rate stands from it: short of the box's edge by the line's own width. */
const REACH = 46

/**
 * The points one side's line is drawn through: the first and the last reading of
 * `run`, and between them one for every ten seconds. All readings, two seconds
 * apart, drew a jagged fringe at the right edge beside the hub's minutes. The
 * mean, as those minutes are, or the line would step up where the two meet; but
 * where a reading stands an eighth of the scale above it, that reading, or a
 * burst would shrink as its ten seconds filled up.
 */
const GRAIN = 10_000
function outline(run: Sample[], pick: (s: Sample) => number, top: number): Sample[] {
  const newest = run[run.length - 1]
  const bins: Sample[][] = []
  for (const s of run.slice(1, -1)) {
    const bin = bins[bins.length - 1]
    if (bin && Math.floor(bin[0].at / GRAIN) === Math.floor(s.at / GRAIN)) bin.push(s)
    else bins.push([s])
  }
  const out = [run[0]]
  for (const bin of bins) {
    const mean = (of: (s: Sample) => number) => bin.reduce((sum, s) => sum + of(s), 0) / bin.length
    const even = { at: mean((s) => s.at), rx: mean((s) => s.rx), tx: mean((s) => s.tx) }
    const high = bin.reduce((hi, s) => (pick(s) > pick(hi) ? s : hi))
    const above = (level: number) => pick(high) - level > top / 8
    // The mean of a push or two just before the last bent the line's end into a
    // hook: only there if it stands out from the points either side of it.
    if (above(pick(even))) out.push(high)
    else if (newest.at - even.at >= 4_000 || above(Math.max(pick(out[out.length - 1]), pick(newest)))) out.push(even)
  }
  return [...out, newest]
}

/**
 * This far apart, two readings have a minute between them that the hub does not
 * have either (`backfill`, api.ts), and no line. It leaves out those of its
 * minutes within half a minute of a push, so up to there none need be missing.
 * Nor is there a line across a silent push, however near the readings either side.
 */
const GAP = 120_000
function unbroken(pushes: Sample[]): Sample[][] {
  const runs: Sample[][] = []
  pushes.forEach((s, i) => {
    if (s.silent) return
    if (i && !pushes[i - 1].silent && s.at - pushes[i - 1].at < GAP) runs[runs.length - 1].push(s)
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

/** The last `span` ms of `history`, or null while it holds no line: that takes two readings with no gap between them. */
export function wake(pushes: Sample[], span: number): Wake | null {
  const newest = pushes.findLast((s) => !s.silent)
  if (!newest) return null
  // On a time axis: the newest at the right edge, `span` back at the left. A
  // history shorter than that starts part-way across rather than stretching a
  // few seconds over the whole width.
  const end = pushes[pushes.length - 1].at, start = end - span
  // From one reading before the window on, for the point at its left edge.
  const from = pushes.findIndex((s) => s.at >= start)
  const runs = unbroken(pushes.slice(Math.max(0, from - 1))).filter((run) => run.length > 1 && run[run.length - 1].at > start)
  if (!runs.length) return null
  // Of what is drawn: a reading alone between two gaps would press the lines flat
  // under a figure nobody could find on them. The dots show the newest, if it is of now.
  const live = newest.at === end
  const seen = [...runs.flat().filter((s) => s.at >= start), ...(live ? [newest] : [])]
  const peak = { rx: Math.max(...seen.map((s) => s.rx)), tx: Math.max(...seen.map((s) => s.tx)) }
  const top = Math.max(peak.rx, peak.tx, 1)
  const across = (at: number) => round2(100 - ((end - at) / span) * 100)
  const gaps: Wake["gaps"] = []
  let reached = 0
  for (const run of runs) {
    // Less than a hundredth of the width is a line that starts a few seconds in.
    if (across(run[0].at) - reached >= 1) gaps.push([reached, across(run[0].at)])
    reached = across(run[run.length - 1].at)
  }
  if (100 - reached >= 1) gaps.push([reached, 100])
  const side = (key: "rx" | "tx", away: 1 | -1): WakeSide & { from: number } => {
    // Held to its highest in view: the point at the left edge, worked out between
    // two, can be most of a burst just before it.
    const point = (s: Sample): Point => [across(s.at), round2(WATER + away * (Math.min(s[key], peak[key]) / top) * REACH)]
    const lines = runs.map((run) => lineFrom(outline(run, (s) => s[key], top), start).map(point))
    const drawn = lines.map(curve)
    return {
      line: drawn.join(" "),
      area: lines.map((p, i) => `${drawn[i]} L${p[p.length - 1][0]},${WATER} L${p[0][0]},${WATER} Z`).join(" "),
      now: point(newest),
      from: lines[0][0][0],
    }
  }
  const up = side("tx", -1), down = side("rx", 1)
  return { up, down, from: Math.min(up.from, down.from), to: across(runs[0][runs[0].length - 1].at), live, gaps, peak }
}

/**
 * Whether to wait with `drawn`: the history is on its way (`filling`), and there
 * is less than a minute of line. Drawn at once, that was a sliver at the right
 * edge of still water, under "十分钟前" and a highest that was a few seconds'.
 */
export const awaited = (drawn: Wake | null, filling: boolean) =>
  filling && (!drawn || drawn.gaps.reduce((sum, [from, to]) => sum + to - from, 0) > 90)
