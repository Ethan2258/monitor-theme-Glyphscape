/**
 * The whole window in small, for the zoom's track (detail/RangeControl.tsx):
 * a line for each of `keys` as an SVG path in a box 100 by 100, all on one
 * scale, at about `most` points.
 *
 * Each line is thinned on its own samples. Thinned by row, a probe asked less
 * often than the others fell between the rows kept and lost its whole line.
 * One sample is kept to a slot of the clock rather than one in so many, so the
 * window moving on by a minute leaves the points where they were.
 */
export function overviewLines<K extends string>(
  rows: readonly ({ ts: number } & { [key in K]?: unknown })[],
  keys: readonly K[],
  [from, to]: readonly [number, number],
  most: number,
): string[] {
  const step = (to - from) / most
  let lo = Infinity
  let hi = -Infinity
  const lines = keys.map((key) => {
    const kept: [number, number][] = []
    let last: [number, number] | undefined
    let slot = NaN
    for (const row of rows) {
      const v: unknown = row[key]
      if (typeof v !== "number" || row.ts < from || row.ts > to) continue
      last = [row.ts, v]
      const at = Math.floor(row.ts / step)
      if (at === slot) continue
      slot = at
      kept.push(last)
    }
    if (last && kept.at(-1) !== last) kept.push(last)
    for (const [, v] of kept) {
      lo = Math.min(lo, v)
      hi = Math.max(hi, v)
    }
    return kept
  })
  const span = Math.max(1, hi - lo)
  return lines.map((kept) =>
    kept.map(([ts, v], i) => `${i ? "L" : "M"}${(((ts - from) / (to - from)) * 100).toFixed(2)},${(100 - ((v - lo) / span) * 100).toFixed(1)}`).join(""))
}
