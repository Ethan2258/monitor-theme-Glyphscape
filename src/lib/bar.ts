/**
 * How far a meter's full-length bar is slid out of its track, `thick` px high:
 * at least its own round end shows, since 0.3 % came out as a sliver of one; and
 * nothing at all of a share that prints as 0.0 %, a pixel further out than its
 * length, or half of one still showed in a track that begins between two.
 */
export const slide = (pct: number | null, thick: number) =>
  pct === null || pct < 0.05 ? "translateX(calc(-100% - 1px))" : `translateX(max(-100% + ${thick}px, ${+(Math.min(100, pct) - 100).toFixed(2)}%))`
