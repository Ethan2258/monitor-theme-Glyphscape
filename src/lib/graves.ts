/** The largest they stand, of the size upstream draws them at, and the least. */
const MOST = 0.65
const LEAST = 0.2
/** Of the scene's shorter side: how far its ground rises over the horizon, and the tallest cross over that. */
const RISE = 0.026
const CROSS = 0.129
/** Left free under the text, in px. */
const CLEAR = 4

/**
 * How large the realm's graves stand where the text over them ends `room` px
 * above the horizon: the tallest cross there can be stays clear of it, wherever
 * it falls. In steps of a twentieth, as every new size paints the graveyard anew.
 */
export const graveSize = (room: number, side: number) =>
  Math.max(LEAST, Math.min(MOST, Math.floor((((room - CLEAR) / side - RISE) / CROSS) * 20) / 20))
