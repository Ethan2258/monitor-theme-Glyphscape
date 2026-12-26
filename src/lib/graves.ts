/** The largest they stand, of the size upstream draws them at, and the least worth drawing. */
const MOST = 0.65
const LEAST = 0.15
/** Of the scene's shorter side: how far its ground rises over the horizon, and the tallest cross over that. */
const RISE = 0.026
const CROSS = 0.129
/** Left free under the text, in px. */
const CLEAR = 4

/**
 * How large the realm's graves stand where the text over them ends `room` px
 * above the horizon: the tallest cross there can be stays clear of it, wherever
 * it falls. In steps of a twentieth, as every new size paints the graveyard
 * anew; 0, for none, where not even the least fits.
 */
export function graveSize(room: number, side: number) {
  const size = Math.floor((((room - CLEAR) / side - RISE) / CROSS) * 20) / 20
  return size < LEAST ? 0 : Math.min(MOST, size)
}

/**
 * Holds what stands behind each page at the smallest it has been at this width.
 * A line over the figures that wraps and unwraps, as the busiest machine's name
 * does on a phone, moved the text by enough for graves of another size, and every
 * stone with it; or for the large tree to go and come back.
 */
export function steady() {
  const held = new Map<string, number>()
  let at = 0
  return (width: number, page: string, size: number) => {
    if (width !== at) held.clear()
    at = width
    const kept = Math.min(size, held.get(page) ?? size)
    held.set(page, kept)
    return kept
  }
}
