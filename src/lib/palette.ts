import { setAside, showSeen } from "@/lib/aside"
import { setPondTheme, stir, syncPond } from "@/lib/pond"
import { setRealmTheme, syncRealm } from "@/lib/realm"
import { hush } from "@/lib/still"
import { headed, swapper } from "@/lib/swap"

/**
 * The page's palette, and how it changes: the page switches at once under a
 * snapshot of how it looked, and the snapshot dissolves cleanly into the new
 * one over FADE -- opacity only, on the compositor (`.palette-swap`, index.css)
 * -- while a few rings spread on the water from the toggle.
 *
 * With reduced motion it switches at once.
 */

const root = document.documentElement
const reduced = matchMedia("(prefers-reduced-motion: reduce)")

/** How long the blend takes; index.css's `.palette-fade` matches it. */
export const FADE = 560

type Point = { x: number; y: number }

let fading: ReturnType<typeof setTimeout> | undefined
let globeSync: (() => void) | null = null

/** Registers the mounted Globe's immediate repaint hook without eagerly bundling Globe.tsx. */
export function registerGlobeSync(fn: (() => void) | null) {
  globeSync = fn
}

export function syncGlobeTheme() {
  globeSync?.()
}

/** Whether view-transition snapshots are available for scene/palette cross-fades. */
export function canCrossFade(): boolean {
  return typeof document.startViewTransition === "function" && !reduced.matches && !document.hidden
}

/**
 * Switches `toggle` in at once, everything held still, for a switch with no
 * snapshot over it: under a view transition `.palette-swap` holds the page
 * instead. The hold reaches only what has a transition (`.palette-hold`,
 * index.css): as a rule for every element, letting go of it styled the whole
 * page a second time.
 */
function atOnce(toggle: () => void) {
  clearTimeout(fading)
  root.classList.remove("palette-fade")
  root.classList.add("palette-hold")
  toggle()
  void document.body.offsetWidth
  root.classList.remove("palette-hold")
}

/**
 * The snapshot way: `toggle` applied at once inside a view transition, so the
 * new page dissolves cleanly over the old snapshot (`mix-blend-mode: normal`),
 * the page's own transitions of colour held meanwhile (lib/swap.ts).
 */
const swap = swapper(root.classList, (change) => {
  const letBack = setAside(document.querySelectorAll("[data-node]"), {
    height: innerHeight,
    focus: document.activeElement,
    frame: requestAnimationFrame,
    // Typing narrows the list and a click sorts it. Heard on the way down, so
    // the cards are back before the page acts on it; the click that brought the
    // change is past that already.
    onScroll: (run) => {
      const on = ["scroll", "resize", "keydown", "click"]
      for (const type of on) addEventListener(type, run, { capture: true, passive: true })
      return () => on.forEach((type) => removeEventListener(type, run, true))
    },
  })
  const transition = document.startViewTransition(() => {
    change()
    // A change of scene also changes the height of the page's head.
    showSeen()
  })
  // Settled whether it ran to its end, was cut short by the next, or failed.
  transition.finished.then(letBack, letBack)
  return transition
})
function crossFade(toggle: () => void): boolean {
  if (!canCrossFade()) return false
  swap(() => {
    clearTimeout(fading)
    root.classList.remove("palette-fade")
    toggle()
  })
  return true
}

// Where light and dark were last told to go; boot.js set the class first.
const turning = headed(root.classList.contains("dark"))

/** Switches the palette at once; nothing to do where the page is there already, or on its way. */
export function applyPalette(dark: boolean) {
  if (turning(dark)) change(dark, false)
}

/** Light to dark or back: blended over FADE when `animate`, otherwise at once. */
function change(dark: boolean, animate: boolean, afterToggle?: () => void) {
  const blend = animate && !reduced.matches
  const toggle = () => {
    root.classList.toggle("dark", dark)
    afterToggle?.()
    syncGlobeTheme()
  }
  // The snapshot dissolves cleanly; the scenes and globe switch at once beneath it.
  if (
    blend &&
    crossFade(() => {
      // The page first: the scenes measure themselves as they repaint, which
      // before the class went on worked out every style in the old palette.
      toggle()
      setPondTheme(dark, 0)
      setRealmTheme(dark, 0)
    })
  ) {
    return
  }
  setPondTheme(dark, blend ? FADE : 0)
  setRealmTheme(dark, blend ? FADE : 0)
  if (!blend) {
    // At once: every transition held, so nothing fades on its own.
    atOnce(toggle)
    return
  }
  // The root's transition carries the tokens (index.css, `.palette-fade`).
  root.classList.add("palette-fade")
  root.classList.toggle("dark", dark)
  afterToggle?.()
  // The globe follows the blend frame by frame, and is woken for it if its
  // loop had come to rest.
  syncGlobeTheme()
  clearTimeout(fading)
  fading = setTimeout(() => root.classList.remove("palette-fade"), FADE + 80)
}

/**
 * Puts the page in a scene's own palette -- the pond's warm paper and ink, or
 * the realm's grey-green (the root's `wraith` class, index.css) -- blended over
 * FADE when `animate`, as a change of light and dark is.
 */
export function applyScene(wraith: boolean, animate = false) {
  if (root.classList.contains("wraith") === wraith) return
  if (!animate || reduced.matches) {
    root.classList.toggle("wraith", wraith)
    syncGlobeTheme()
    return
  }
  hush(FADE + 80)
  if (
    crossFade(() => {
      root.classList.toggle("wraith", wraith)
      syncGlobeTheme()
    })
  ) {
    return
  }
  root.classList.add("palette-fade")
  root.classList.toggle("wraith", wraith)
  syncGlobeTheme()
  clearTimeout(fading)
  fading = setTimeout(() => root.classList.remove("palette-fade"), FADE + 80)
}

/** How long a switch of scene waits for the engine of the one picked. */
const ENGINE_WAIT = 1500
let sceneSeq = 0

/**
 * Switches both the scene canvas and its palette inside one unified view
 * transition, the engine fetched first, so the new canvas is already sized and
 * painted when the browser captures the incoming snapshot. Fetched before the
 * transition rather than inside it, where the whole page stands still until it
 * arrives: four seconds on a slow line. After `ENGINE_WAIT` the palette goes
 * ahead and the scene follows. Of two picks made meanwhile, the later stands.
 */
export function transitionScene(wraith: boolean, prepare: () => Promise<unknown> | void, commit: () => void): boolean {
  if (!canCrossFade()) {
    sceneSeq++
    return false
  }
  const seq = ++sceneSeq
  const toggle = () => {
    root.classList.toggle("wraith", wraith)
    commit()
    syncPond()
    syncRealm()
    syncGlobeTheme()
  }
  const go = () => {
    if (seq !== sceneSeq) return
    hush(FADE + 80)
    // Hidden meanwhile, there is no transition to be had.
    if (!crossFade(toggle)) atOnce(toggle)
  }
  const engine = prepare()
  // Failing, the scene asks for it again itself.
  if (engine) void Promise.race([engine, new Promise((r) => setTimeout(r, ENGINE_WAIT))]).then(go, go)
  else go()
  return true
}

/**
 * Changes the palette with a blend. `update` brings the rest of the page into
 * the new state -- the toggle's own icon among it. Live figures that arrive
 * meanwhile wait until the blend is done, so no long frame lands in it. Where
 * the palette stays as it is (light by hand to light by the system), `update` alone.
 */
export function transitionPalette(dark: boolean, at: Point | undefined, update: () => void) {
  if (!turning(dark)) return update()
  hush(FADE + 80)
  // Before the change: it measures the water, and a view transition just begun
  // has the whole page's styles to work out for anyone who asks.
  if (at && !reduced.matches) stir(at)
  change(dark, true, update)
}
