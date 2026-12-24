/**
 * Which cards sit a change of palette out. Every colour on the page changes in
 * one frame, and the browser works out the styles of the cards it has ready
 * beyond the screen along with those in it: half of the 2300 elements of that
 * frame were in cards nobody could see. Those just out of sight step aside
 * (`data-aside`, index.css) before the change and come back, a few a frame, once
 * the dissolve is over: let back during it, they cost it a frame in twenty.
 *
 * A reader must never meet an empty card, so whatever may bring one onto the
 * screen lets it back first: the change itself (`showSeen`), and anything the
 * visitor does meanwhile (`onScroll`).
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
  /** Runs on every scroll, and whatever else of the visitor's may move the list, until the function it returns is called. */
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
/** How far off the screen a card is; negative on it. */
const beyond = (card: Card, height: number) => {
  const { top, bottom } = card.getBoundingClientRect()
  return Math.max(top - height, -bottom)
}

/** The cards aside now, nearest first. One set for the page: a switch that cuts another short takes over what is left of it. */
let away: Card[] = []
let screen = 0
let still = () => {}

function letBack(cards: Card[]) {
  for (const card of cards) mark(card, false)
  away = away.filter((card) => !cards.includes(card))
  if (!away.length) still()
}

/** Lets back those a change has brought onto the screen. */
export function showSeen() {
  // All measured before any is let back, or each would lay the page out again.
  letBack(away.filter((card) => beyond(card, screen) < 0))
}

let latest = 0

/**
 * Sends the cards just out of sight aside, and returns what lets them back,
 * nearest first. Called again meanwhile, only the latest call's does.
 */
export function setAside(cards: Iterable<Card>, { height, focus, frame, onScroll }: Env): () => void {
  still()
  const mine = ++latest
  const off = new Map<Card, number>()
  for (const card of cards) {
    const by = beyond(card, height)
    if (by >= 0 && by < height * READY && !(focus && card.contains(focus))) off.set(card, by)
  }
  for (const card of away) if (!off.has(card)) mark(card, false)
  for (const card of off.keys()) mark(card, true)
  away = [...off.keys()].sort((a, b) => off.get(a)! - off.get(b)!)
  screen = height
  still = away.length ? onScroll(() => letBack(away)) : () => {}
  const step = () => {
    if (mine !== latest || !away.length) return
    showSeen()
    letBack(away.slice(0, A_FRAME))
    frame(step)
  }
  return () => frame(step)
}
