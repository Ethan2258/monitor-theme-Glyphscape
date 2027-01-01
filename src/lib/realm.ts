/**
 * The ghost realm behind the page: ascii-ghost's scene, started on a canvas that
 * fills the head of the page, behind the header and the overview. It paints its
 * own sky, graveyard and fog. Its wraiths fade as they pass under text marked
 * `data-sky-dim`, as the pond's koi do, re-measured whenever the head of the
 * page changes (lib/pond.ts, followLayout).
 */

import { arrive } from "@/lib/arrive"
import { cancelFrame, requestBeat } from "@/lib/beat"
import { chunk, persist } from "@/lib/chunk"
import { graveSize, steady } from "@/lib/graves"
import { followLayout, SCENE_FPS, sceneDpr, setCardless } from "@/lib/pond"
import type { Sky } from "@/vendor/ascii-ghost/scene.js"

let sky: Sky | null = null
// Mounted in this very task: measured and painted already, so a sync has nothing to add.
let fresh = false

const root = document.documentElement

/**
 * The realm's palette follows the page's: over `duration` milliseconds it blends
 * from one to the other frame by frame, in the same ease as the page's colours.
 */
export function setRealmTheme(dark: boolean, duration = 0) {
  void sky?.setTheme(!dark, { duration })
}

// One request for the engine, shared by the idle prefetch, the scene menu and
// the realm itself. Keeping the resolved module lets a scene switch mount
// synchronously in a layout effect before a view transition captures its frame.
type RealmModule = typeof import("@/vendor/ascii-ghost/scene.js")
const engine = chunk<RealmModule>(() => import("@/vendor/ascii-ghost/scene.js"))
export const loadRealmEngine = engine.load

let warmed = false

/** By when the scene has looked for a graphics card: 1.2 s after its start, on idle, half a second at most. */
const CARD_KNOWN = 2500

/** How far down the head of the page the last of its text ends, in px. */
function textEnd() {
  const head = document.querySelector(".scene-band")
  if (!head) return 0
  const ends = [...head.querySelectorAll("[data-sky-dim]")].map(
    (el) => el.getBoundingClientRect().bottom - parseFloat(getComputedStyle(el).paddingBottom),
  )
  return Math.max(...ends, 0) - head.getBoundingClientRect().top
}

/**
 * How far to the right the words at the head of a node's page go, with the edge of
 * a badge round them: the boxes they stand in go all the way. 0 on another page.
 */
function wordsEnd() {
  const head = document.querySelector("[data-frame=node]")
  if (!head) return 0
  const words = document.createTreeWalker(head, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  let right = 0
  while (words.nextNode()) {
    range.selectNodeContents(words.currentNode)
    right = Math.max(right, range.getBoundingClientRect().right)
  }
  return right + 12
}

/**
 * Whether the large tree, from 1024 px, stands clear of what the head of the page
 * holds: of the overview's figures it does beside the globe. Where they go all the
 * way across, as with the globe turned off, its branches ran through their names.
 * With the overview turned off, of the globe alone, or of nothing; on a node's page,
 * of a name that ends short of it. Not before it is known which of these it is.
 */
function treeFits() {
  const head = document.querySelector(".scene-band")
  const home = document.querySelector("[aria-label=概览], [data-no-globe]")
  const node = document.querySelector("[data-frame=node]")
  if (!head || (!home && !node) || !matchMedia("(min-width: 64rem)").matches) return false
  // Its trunk is at nine tenths of a head wider than it is tall, as every one is that
  // has the room, and its branches reach left of that by up to 0.577 of the shorter
  // side (12 000 000 runs: 1 000 000 seeds across 12 shapes).
  const { width, height } = head.getBoundingClientRect()
  const text = home ? (home.firstElementChild?.getBoundingClientRect().right ?? 0) : wordsEnd()
  return text < width * 0.9 - Math.min(width, height) * 0.58
}

const PHONE = matchMedia("(max-width: 39.9375rem)")
const graves = steady()
const tree = steady()
/**
 * What the scene stands behind, for `steady`: the route, a node's name, or the overview
 * with its globe or without, its figures in or not yet; and how far down that starts, which a notice moves.
 */
function page() {
  const section = document.querySelector<HTMLElement>(".scene-band section")
  return [location.pathname, section?.querySelector("h1")?.textContent, section?.hasAttribute("data-no-globe"), section?.hasAttribute("data-frame"), section?.offsetTop].join("|")
}

/** What the realm is started with, on the page and to warm it. */
const options = () => ({
  theme: root.classList.contains("dark") ? "dark" : "light",
  leftTree: false,
  rightTree: () => tree(root.clientWidth, page(), +treeFits()) > 0,
  // Beneath the text, wherever they fall: at the size upstream draws them a
  // cross ran into the amounts. And no more ground under a long notice, which
  // makes the head taller but not the space below the text; on a phone, less of
  // it for the graves to have the room.
  graves: (horizon, side) => graves(root.clientWidth, page(), graveSize(horizon - textEnd(), side)),
  get maxGround() {
    return PHONE.matches ? 28 : 60
  },
  fps: SCENE_FPS,
  requestFrame: requestBeat,
  cancelFrame,
  maxDpr: sceneDpr,
} satisfies Parameters<RealmModule["mount"]>[1])

/**
 * Draws the realm itself, twice, on a canvas nobody sees, so the
 * first switch to the ghosts meets nothing for the first time: not the font and
 * its glyphs, and not the ways of drawing the scene uses, for each of which the
 * graphics card first compiles a program -- 150 ms and more, all of it in the
 * first frames of the switch. As wide as the page, for the glyphs' size goes by
 * the width, and as tall as its head: the tree and the ground of a lower one were
 * small enough to be filled another way than in the scene. Not needed where the
 * realm is on the page already.
 */
function warmRealm({ mount }: RealmModule) {
  if (warmed || sky) return
  warmed = true
  const canvas = document.createElement("canvas")
  canvas.setAttribute("aria-hidden", "true")
  const height = document.querySelector<HTMLElement>(".scene-band")?.offsetHeight || 160
  canvas.style.cssText = `position:absolute;top:0;left:0;width:100%;height:${height}px;opacity:0;pointer-events:none;z-index:-1`
  document.body.append(canvas)
  // Painted as it is mounted, with no wraith to be seen yet, and once more a step
  // on, with their eyes and mouths, which are pictures of their own: some 40 ms
  // in the first switch without it. No frames after that, the first of which,
  // with reduced motion, runs four seconds of drifting.
  const scene = mount(canvas, { ...options(), graves: undefined, requestFrame: () => 0 })
  scene.simulate(1 / 30, 1 / 30)
  // A canvas hands its drawing over at the end of the frame, so it stays for that.
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      scene.destroy()
      canvas.remove()
    }),
  )
}

/**
 * Fetches the realm's engine ahead of need: on idle after the page has loaded,
 * and as the scene menu opens, and warms it once it is here. Fetched
 * on the click itself, as before, the first switch to the ghosts waited on the
 * network and the parse on top of setting the scene up. After a failure here the
 * real start asks again.
 */
export function preloadRealm() {
  loadRealmEngine()
    .then((engine) => {
      if (warmed) return
      const warm = () => warmRealm(engine)
      if (typeof requestIdleCallback === "function") requestIdleCallback(warm, { timeout: 2000 })
      else setTimeout(warm, 200)
    })
    .catch(() => {})
}

/**
 * Synchronously resizes, re-measures and repaints the live realm canvas so a
 * route or scene view transition captures the exact new size with zero flash.
 */
export function syncRealm() {
  if (!sky || fresh) return
  sky.resize()
  sky.measure()
  sky.redraw()
}

/**
 * Starts the realm on `canvas`. Returns what stops it. Once preloaded, mounts
 * synchronously so switching scenes never flashes a blank frame.
 */
export function startRealm(canvas: HTMLCanvasElement): () => void {
  let unfollow = () => {}
  let started: Sky | null = null
  let look: ReturnType<typeof setTimeout> | undefined
  const init = ({ mount }: RealmModule) => {
    started = mount(canvas, options())
    sky = started
    fresh = true
    queueMicrotask(() => {
      fresh = false
    })
    const ask = () => {
      const gpu = started?.stats().gpu
      // A new size or a font arriving puts its look off: ask again.
      if (gpu === null) look = setTimeout(ask, CARD_KNOWN)
      else if (gpu !== undefined && setCardless(!gpu)) started?.resize()
    }
    look = setTimeout(ask, CARD_KNOWN)
    // The globe may go, or the text end elsewhere, and leave the head as tall as
    // it was. Not while the window is dragged wider, which the scene waits out.
    let width = canvas.clientWidth
    if (canvas.parentElement) unfollow = followLayout(canvas.parentElement, () => {
      if (canvas.clientWidth === width) started?.resize()
      width = canvas.clientWidth
      started?.measure()
    })
    if (late) arrive(canvas)
  }
  // Its engine still on the way, it comes to a page that is up already.
  let late = false
  const giveUp = persist(engine, init)
  late = true
  return () => {
    giveUp()
    unfollow()
    clearTimeout(look)
    if (started) {
      if (sky === started) sky = null
      started.destroy()
      started = null
    }
  }
}
