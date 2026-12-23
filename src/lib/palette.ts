import { setPondTheme, stir, syncPond } from "@/lib/pond"
import { setRealmTheme, syncRealm } from "@/lib/realm"
import { hush } from "@/lib/still"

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
let swapSeq = 0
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
 * Switches `toggle` in at once, everything held still: for a switch with no
 * snapshot over it. It costs the whole page's styles twice, once held and once
 * let go; under a view transition `.palette-swap` holds them instead.
 */
function atOnce(toggle: () => void) {
  clearTimeout(fading)
  root.classList.remove("palette-fade")
  const hold = document.createElement("style")
  hold.textContent = "*,*::before,*::after{transition:none!important}"
  document.head.append(hold)
  toggle()
  void document.body.offsetWidth
  hold.remove()
}

/**
 * The snapshot way: `toggle` applied at once inside a view transition, so the
 * new page dissolves cleanly over the old snapshot (`mix-blend-mode: normal`).
 * `.palette-swap` holds the page's own transitions of colour until the dissolve
 * is over. It goes on with the new palette, not before, so that the page's
 * styles, two thousand elements of them, are worked out once.
 * Sequence-guarded so rapid toggles never strip `.palette-swap` from a newer swap.
 */
function crossFade(toggle: () => void): boolean {
  if (!canCrossFade()) return false
  const seq = ++swapSeq
  const swap = document.startViewTransition(() => {
    clearTimeout(fading)
    root.classList.remove("palette-fade")
    root.classList.add("palette-swap")
    toggle()
  })
  void swap.ready.catch(() => {})
  void swap.updateCallbackDone.catch(() => {})
  void swap.finished
    .finally(() => {
      if (swapSeq === seq) root.classList.remove("palette-swap")
    })
    .catch(() => {})
  return true
}

/** Switches the palette: blended over FADE when `animate`, otherwise at once. */
export function applyPalette(dark: boolean, animate = false, afterToggle?: () => void) {
  // Already there (the page following a change it has just made): nothing to do.
  if (root.classList.contains("dark") === dark) {
    afterToggle?.()
    return
  }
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
  const change = () => {
    root.classList.toggle("wraith", wraith)
    commit()
    syncPond()
    syncRealm()
    syncGlobeTheme()
  }
  const swap = () => {
    if (seq !== sceneSeq) return
    hush(FADE + 80)
    // Hidden meanwhile, there is no transition to be had.
    if (!crossFade(change)) atOnce(change)
  }
  const engine = prepare()
  // Failing, the scene asks for it again itself.
  if (engine) void Promise.race([engine, new Promise((r) => setTimeout(r, ENGINE_WAIT))]).then(swap, swap)
  else swap()
  return true
}

/**
 * Changes the palette with a blend. `update` brings the rest of the page into
 * the new state -- the toggle's own icon among it. Live figures that arrive
 * meanwhile wait until the blend is done, so no long frame lands in it.
 */
export function transitionPalette(dark: boolean, at: Point | undefined, update: () => void) {
  hush(FADE + 80)
  // Before the change: it measures the water, and a view transition just begun
  // has the whole page's styles to work out for anyone who asks.
  if (at && !reduced.matches) stir(at)
  applyPalette(dark, true, update)
}
