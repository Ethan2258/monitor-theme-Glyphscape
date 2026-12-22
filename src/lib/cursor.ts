/** Where a chart's cursor may stand: the rows in view, by their place among `rows`, which are ordered in time. */
export type InView = [first: number, last: number]

type Timed = { ts: number }

/**
 * The rows within `[from, to]`. A zoomed chart is given one more on either side,
 * so that its lines run on to the edges; the cursor on one of those named a time
 * outside the plot, with no line drawn at it. Where no row is in view, the last
 * comes before the first.
 */
export function inView(rows: readonly Timed[], [from, to]: readonly [number, number]): InView {
  let first = 0
  let last = rows.length - 1
  while (first <= last && rows[first].ts < from) first++
  while (last >= first && rows[last].ts > to) last--
  return [first, last]
}

/** The place of the row in view nearest `ts`, by binary search, or -1 where none is. */
export function nearest(rows: readonly Timed[], ts: number, [first, last]: InView): number {
  if (last < first) return -1
  let lo = first
  let hi = last
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (rows[mid].ts < ts) lo = mid
    else hi = mid
  }
  return Math.abs(rows[lo].ts - ts) <= Math.abs(rows[hi].ts - ts) ? lo : hi
}
