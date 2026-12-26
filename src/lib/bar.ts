/**
 * How far a meter's full-length bar is slid out of its track, `thick` px high:
 * at least its own round end shows, since 0.3 % came out as a sliver of one; and
 * nothing at all of a share that prints as 0.0 %.
 */
export const slide = (pct: number | null, thick: number) =>
  pct === null || pct < 0.05 ? "translateX(-100%)" : `translateX(max(-100% + ${thick}px, ${+(Math.min(100, pct) - 100).toFixed(2)}%))`
