/**
 * Which cards sit a change of palette out. Every colour on the page changes in
 * one frame, and the browser works out the styles of the cards it has ready
 * beyond the screen along with those in it: half of the 2300 elements of that
 * frame were in cards nobody could see. Those just out of sight step aside
 * (`data-aside`, index.css) before the change and come back, a few a frame, once
 * the dissolve is over: let back during it, they cost it a frame in twenty.
 */

/** What is asked of a card's element. */
type Card = {
  getBoundingClientRect(): { top: number; bottom: number }
  contains(el: unknown): boolean
  toggleAttribute(name: string, on: boolean): unknown
}
type Env = {
  /** The screen's. */
  height: number
  /** What holds the keyboard's focus: its card stays, or it would lose it. */
  focus: unknown
  /** Runs once in the next frame. */
  frame: (run: () => void) => void
  /** Runs on every scroll until the function it returns is called. */
  onScroll: (run: () => void) => () => void
}

/**
 * How far beyond the screen the browser keeps cards ready, in screens: Chrome's
 * `content-visibility: auto` takes one and a half. Those further off it leaves
 * out by itself.
 */
const READY = 2
/** Cards let back in one frame: a row of the widest grid. */
const A_FRAME = 4

const mark = (card: Card, on: boolean) => card.toggleAttribute("data-aside", on)

/**
 * Sends the cards just out of sight aside, and returns what lets them back,
 * nearest first. A scroll meanwhile lets back all of them at once.
 */
export function setAside(cards: Iterable<Card>, { height, focus, frame, onScroll }: Env): () => void {
  const away: { card: Card; off: number }[] = []
  for (const card of cards) {
    const { top, bottom } = card.getBoundingClientRect()
    const off = Math.max(top - height, -bottom)
    if (off >= 0 && off < height * READY && !(focus && card.contains(focus))) away.push({ card, off })
  }
  if (!away.length) return () => {}
  away.sort((a, b) => a.off - b.off)
  for (const { card } of away) mark(card, true)
  const letBack = (n: number) => {
    for (const { card } of away.splice(0, n)) mark(card, false)
    if (!away.length) still()
  }
  const still = onScroll(() => letBack(away.length))
  const step = () => {
    if (!away.length) return
    letBack(A_FRAME)
    frame(step)
  }
  return () => frame(step)
}
