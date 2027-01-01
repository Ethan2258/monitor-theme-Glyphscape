import { startTransition, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { EmptyState } from "@/components/EmptyState"
import { BackIcon, DoorIcon, RippleIcon, SearchIcon } from "@/components/icons"
import { SceneMenu, ThemeMenu, type SceneChoice, type ThemeChoice } from "@/components/ThemeMenu"

import { DetailFrame } from "@/components/DetailFrame"
import { Hero } from "@/components/Hero"
import { late } from "@/components/Late"
import { NodeHead, NodeHeadFrame } from "@/components/NodeCard"
import { NodeList } from "@/components/NodeList"
import { Regions, RegionsFrame } from "@/components/Regions"
import { SceneStage } from "@/components/SceneStage"
import { Card } from "@/components/ui/card"
import { keepWithList, openAdmin, preloadAdmin, readKept, readMeSnapshot, recordMeSnapshot } from "@/lib/admin"
import { api, askAgain, useNodes } from "@/lib/api"
import { rateLine } from "@/lib/cost"
import { chunk } from "@/lib/chunk"
import { cachedConfig, configLost, DEFAULTS, loadConfig, type Config } from "@/lib/config"
import { prefetchDetailHistory } from "@/lib/detail-cache"
import { chooseFilters, isSortKey, narrow, NO_FILTERS, searchNodes, type FilterChoice, type Filters } from "@/lib/filter"
import { headFor, noteList, readFrame, sizeFor, useFrame } from "@/lib/frame"
import { applyPalette, applyScene, canCrossFade, transitionPalette, transitionScene } from "@/lib/palette"
import { withFill } from "@/lib/ping"
import { loadPondEngine, preloadPond, syncPond } from "@/lib/pond"
import { loadRealmEngine, preloadRealm, syncRealm } from "@/lib/realm"
import { hush } from "@/lib/still"
import { useRates } from "@/lib/rates"
import { PingConfig, usePingRanks } from "@/components/CardPing"
import { PHONE, useMedia } from "@/lib/media"
import { cn, listHead, showList } from "@/lib/utils"
import KOI_ICON from "../public/favicon.svg?inline"

// ascii-ghost's own favicon.svg (cba6be9), with every # escaped for the URL.
const WRAITH_ICON =
  'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><defs><linearGradient id="n" x1="0" y1="0" x2="0" y2="1"><stop stop-color="%23060908"/><stop offset=".5" stop-color="%230e1513"/><stop offset="1" stop-color="%2322322c"/></linearGradient><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop stop-color="%23fff"/><stop offset=".5" stop-color="%23e3ebe8"/><stop offset="1" stop-color="%2393aaa1"/></linearGradient><radialGradient id="h"><stop stop-color="%23a9c4ba" stop-opacity=".5"/><stop offset="1" stop-color="%23a9c4ba" stop-opacity="0"/></radialGradient></defs><rect width="32" height="32" rx="7.5" fill="url(%23n)"/><ellipse cx="16" cy="14" rx="16" ry="15" fill="url(%23h)"/><path d="M15.3 2.2C21.4 2.2 24.9 6.7 24.9 12.4 24.9 16.8 24.3 19.4 24.5 22.2 24.7 25 26 27.3 28.3 29.2 24.7 29.9 21.9 29.2 20 27.2 19.2 28.6 18 29.5 16.3 30.1 15.1 29 14.2 27.8 13.5 26.3 12.2 27.2 10.6 27.7 8.6 27.6 9.1 25.5 8.7 23.7 7.8 21.5 6.6 18.5 5.7 16 5.7 12.4 5.7 6.7 9.2 2.2 15.3 2.2Z" fill="url(%23g)"/><g fill="%23080c0b"><ellipse cx="11.3" cy="12" rx="2.5" ry="3.4" transform="rotate(14 11.3 12)"/><ellipse cx="19.3" cy="12" rx="2.5" ry="3.4" transform="rotate(-14 19.3 12)"/><ellipse cx="15.3" cy="18.7" rx="1.7" ry="2.7"/></g></svg>'

const DEFAULT_ICON =
  'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><g fill="%238a8a8a"><rect x="2" y="9" width="3" height="5" rx="1"/><rect x="6.5" y="5" width="3" height="9" rx="1"/><rect x="11" y="2" width="3" height="12" rx="1"/></g></svg>'

const ICON_LINK = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
const INITIAL_ICON = ICON_LINK?.getAttribute("href") ?? "/favicon.svg"
// The hub stamps href="/favicon.svg" with the first 8 hex digits of the served
// file's SHA-256 (`?v=d777706a` for our public/favicon.svg). Any other digest
// means the operator uploaded a site icon in the panel, which stays across scenes.
const HAS_SITE_ICON =
  INITIAL_ICON !== "/favicon.svg" &&
  !INITIAL_ICON.startsWith("/favicon.svg?v=d777706a") &&
  !INITIAL_ICON.startsWith("/favicon.svg?v=8c067ea2")

function syncFavicon(href: string) {
  if (!HAS_SITE_ICON && ICON_LINK && ICON_LINK.getAttribute("href") !== href) ICON_LINK.href = href
}

function syncTitle(nodeName: string | undefined, siteName: string | undefined) {
  document.title = [nodeName, siteName || "Monitor"].filter(Boolean).join(" · ")
}

// `history_days` is absent from hubs predating the hourly tier, which kept a
// week for anonymous callers.
type Me = { authed: boolean; github: boolean; site_name: string; public_page: boolean; history_days?: number; site?: string }

// Split out because the list page draws no chart: the node page and its charts
// are fetched immediately after the list paints.
// One request, shared by the idle prefetch, a hover and the page itself.
const detailFile = chunk(() => import("@/components/NodeDetail").then((m) => m.NodeDetail))
const prefetchDetail = () => {
  // The page asks again itself.
  detailFile.load().catch(() => {})
}
// The hover hints, which no one asks for before the page is there to point at.
const TipLayer = late(chunk(() => import("@/components/Tip").then((m) => m.TipLayer)), null)
// On the tab the address names, which it does before the page is drawn.
const DetailPlace = () => <DetailFrame tab={routeOf().tab} />
const detailPlace = <DetailPlace />
const Detail = late(detailFile, detailPlace, (retry) => (
  <EmptyState
    alert
    title="节点页加载失败"
    action={{
      label: "重试",
      onClick: () => {
        const page = location.pathname
        detailFile.load().then(
          () => {
            document.getElementById("nodes")?.focus({ preventScroll: true })
            retry()
          },
          // Not to be had while the site answers, the file is most likely gone
          // with an upgrade of the theme, and the page as it is now names the
          // new one. Offline, a reload would lose the page that still works.
          () =>
            fetch(page, { cache: "no-store" })
              .then((res) => {
                if (res.ok && location.pathname === page) location.reload()
              })
              .catch(() => {}),
        )
      },
    }}
  >
    网络中断，或主题刚刚更新过。
  </EmptyState>
))

// Storage can be switched off for the site, and then even reading it throws.
function stored(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    // The choice then lasts until the page is closed.
  }
}

// `/node/{id}` is a real page: it survives a reload, can be linked to, and back
// leaves the detail view rather than the site. The hub serves index.html for any
// unknown path, so no server-side route is required.
type DetailTab = "resources" | "latency"

function routeOf(): { id: number | null; tab: DetailTab } {
  const match = location.pathname.match(/^\/node\/(\d+)/)
  const id = match ? Number(match[1]) : null
  return { id, tab: id !== null && new URLSearchParams(location.search).get("tab") === "latency" ? "latency" : "resources" }
}

// Opened at a node's page: what it is drawn with and what its charts show, now
// rather than once the list has said that there is such a node.
const opened = routeOf()
if (opened.id !== null) {
  prefetchDetail()
  prefetchDetailHistory(opened.id, opened.tab)
}

/**
 * Scrolls a node page down to its charts, for a visit meant for them -- from a
 * card's latency strip, or a link with `?tab=latency` -- where they would start
 * in the lower half of the screen or below it: on a phone, under the node's name
 * and its meters. The page renders in stages, so the charts may not be there
 * yet; it then waits for them, a second and a half at most, and glides there
 * rather than jumping. False if they never came.
 */
function revealCharts(smooth: boolean) {
  const area = document.getElementById("node-charts")
  if (!area) return false
  const top = area.getBoundingClientRect().top
  if (top > innerHeight * 0.45) area.scrollIntoView({ block: "start", behavior: smooth && !MOTION.matches ? "smooth" : "instant" })
  return true
}
function revealChartsSoon() {
  const until = performance.now() + 1500
  const look = () => {
    if (!revealCharts(true) && performance.now() < until) requestAnimationFrame(look)
  }
  requestAnimationFrame(look)
}

// Each visit to the list in the history is told apart by a key in its entry's
// state, and the scroll it was left at is kept under that key: back or forward
// to a list then returns to where that visit was left, even one left by back
// or forward, whose entry can no longer be written to by then. A list left by a
// click also writes its scroll into its own entry, which outlasts a reload.
type EntryState = { k?: string; scroll?: number } | null
const newKey = () => Math.random().toString(36).slice(2, 10)
function entryKey() {
  const state = history.state as EntryState
  if (state?.k) return state.k
  const k = newKey()
  history.replaceState({ ...state, k }, "")
  return k
}

// The way back is all the page's own. The browser goes there before the page to
// come has been drawn: back from a node, its page jumped by as far as the list
// had been scrolled, and only then made way for it.
history.scrollRestoration = "manual"
// Where a page was when the tab was reloaded, or left for another site and come
// back to; else, as of the one before that, where a click left it.
const LEFT_KEY = "inkpond:left"
keepWithList(LEFT_KEY, () => ({ k: (history.state as EntryState)?.k, top: scrollY }), "always")
const resumed = (() => {
  const state = history.state as EntryState
  const left = readKept(LEFT_KEY) as { k?: string; top?: number } | null
  return Number(state?.k && left?.k === state.k ? left.top : state?.scroll) || 0
})()
try {
  void sessionStorage.length
} catch {
  // A browser that keeps nothing for the site has it in the entry itself, a moment
  // after each scroll: as the page is left is too late, in Chrome.
  let moment: ReturnType<typeof setTimeout> | undefined
  addEventListener("scroll", () => {
    clearTimeout(moment)
    moment = setTimeout(() => history.replaceState({ ...(history.state as EntryState), scroll: scrollY }, ""), 200)
  })
}

let settling: ReturnType<typeof setTimeout> | undefined
/**
 * Scrolls a page just drawn to where it was left, and keeps it tall enough for
 * that for a second: a node's charts are still to come, and Safari lays out the
 * cards it first comes to without their rows for a moment. Too short meanwhile,
 * the page was back near its top. Nor does the browser move it for that second:
 * Safari, which takes such cards and the page's coming in for something that has
 * grown above, ended up at the foot of the list.
 */
function returnTo(top: number) {
  const { style } = document.body
  const settle = () => void (style.minHeight = style.overflowAnchor = "")
  clearTimeout(settling)
  settle()
  if (top > 0) {
    style.minHeight = `${Math.max(document.documentElement.scrollHeight, routeOf().id === null ? 0 : top + innerHeight)}px`
    style.overflowAnchor = "none"
    settling = setTimeout(settle, 1000)
  }
  scrollTo(0, top)
}

/** Where to scroll and what to focus once the page gone to is on screen: applied in the commit that shows it, so neither page is ever seen at the other's scroll position. */
type Arrival = { top: number; focus: number | null | "title"; charts: boolean }

function useNodeRoute() {
  const [route, setRoute] = useState(() => ({ ...routeOf(), arrival: null as Arrival | null }))
  // The page gone to last, and the one on screen, which for a moment is another.
  const current = useRef(route)
  const onShow = useRef(route.id)
  // Where the list was scrolled to when a node was opened, so that coming back
  // returns there.
  const listScroll = useRef(0)
  const scrolls = useRef(new Map<string, number>())
  const entry = useRef("")
  const leaveList = () => {
    // Back and forward again before the list was drawn, it was never there to be left.
    if (onShow.current !== null) return
    noteList()
    scrolls.current.set(entry.current, scrollY)
    listScroll.current = scrollY
  }
  useEffect(() => {
    // Back and forward land as a click would: on the list where it was left,
    // focus back on the card that was opened; on a node, at the top, focus on
    // its name. Without this, focus fell to the body with the page it was on.
    // Back on the list, focus goes to the card of the node just left.
    entry.current = entryKey()
    const sync = () => {
      const from = current.current.id
      const next = { ...current.current, ...routeOf() }
      current.current = next
      if (from === null) leaveList()
      entry.current = entryKey()
      const back = next.id === null
      const left = scrolls.current.get(entry.current) ?? (history.state as EntryState)?.scroll
      if (next.id === from) {
        setRoute(next)
        // Past a node's page to another visit to the list, two steps at once: to where that one was left.
        if (back && left !== undefined) returnTo(left)
        return
      }
      const top = back ? (left ?? 0) : 0
      next.arrival = { top, focus: back ? from : "title", charts: next.tab === "latency" }
      swapPage(() => setRoute(next))
    }
    addEventListener("popstate", sync)
    return () => removeEventListener("popstate", sync)
  }, [])
  // By the arrival, not the page: back and forward again at once ends on the page
  // it began on, which waited a second for a change that never came.
  useLayoutEffect(() => {
    onShow.current = route.id
    const next = route.arrival
    if (next) {
      returnTo(next.top)
      if (next.charts && !revealCharts(false)) revealChartsSoon()
      // Keyboard and screen-reader visitors land on the node's name, or back on
      // the card they opened, rather than at the top of the document.
      // Sent down to the charts, onto their latency tab instead, where the page now is.
      const target =
        next.focus === "title"
          ? (next.charts && document.getElementById("node-tab-latency")) || document.querySelector<HTMLElement>("h1")
          : next.focus === null
            ? null
            // The card's link, its keyboard way in (NodeLink).
            // Or the list, where a filter leaves that card out.
            : document.querySelector<HTMLElement>(`[data-node="${next.focus}"] a[href]`) ?? listHead()
      if (target) {
        // Guard against `content-visibility: auto` intrinsic-height drift when
        // returning to a card far down the list.
        if (next.focus !== "title" && target !== listHead()) {
          const r = target.getBoundingClientRect()
          if (r.bottom < 0 || r.top > innerHeight) target.scrollIntoView({ block: "center", behavior: "instant" })
        }
        if (target.tagName === "H1" && !target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1")
        target.focus({ preventScroll: true })
      }
    }
    // Synchronously size, measure and paint the active header scene at the new
    // layout & scroll position BEFORE the view transition captures the incoming
    // snapshot (zero squished frames, zero blank frames).
    syncPond()
    syncRealm()
    land("page")
  }, [route.id, route.arrival])
  // Stable, so the list and its cards can skip re-rendering.
  const go = useCallback((next: number | null, tab: DetailTab = "resources") => {
    const from = current.current.id
    // Already on that page -- the site name clicked on the list: no page
    // change. A view transition started for it would wait on a route commit
    // that never comes, holding a frozen picture of the page for its
    // one-second fallback. To the top instead, or to the other tab in place.
    if (next === from) {
      if (next === null || tab === current.current.tab) {
        scrollTo({ top: 0, behavior: MOTION.matches ? "instant" : "smooth" })
        return
      }
      history.replaceState(history.state, "", tab === "latency" ? `/node/${next}?tab=latency` : `/node/${next}`)
      current.current = { ...current.current, tab }
      setRoute(current.current)
      if (tab === "latency") revealChartsSoon()
      return
    }
    const path = next === null ? "/" : tab === "latency" ? `/node/${next}?tab=latency` : `/node/${next}`
    if (next !== null && from === null) {
      leaveList()
      history.replaceState({ ...(history.state as EntryState), scroll: listScroll.current }, "")
    }
    if (location.pathname + location.search !== path) {
      entry.current = newKey()
      history.pushState({ k: entry.current }, "", path)
    }
    const back = next === null && from !== null
    const arrival: Arrival = {
      top: back ? listScroll.current : 0,
      focus: next === null ? (back ? from : null) : "title",
      charts: next !== null && tab === "latency",
    }
    const target = { id: next, tab: next === null ? "resources" : tab, arrival }
    current.current = target
    swapPage(() => setRoute(target))
  }, [])
  const setTab = useCallback((tab: DetailTab) => {
    const id = current.current.id
    if (id === null || current.current.tab === tab) return
    const path = tab === "latency" ? `/node/${id}?tab=latency` : `/node/${id}`
    if (location.pathname + location.search !== path) history.replaceState(history.state, "", path)
    current.current = { ...current.current, tab }
    setRoute(current.current)
  }, [])
  // Opened from a link to a node's latency, at the top of the page: down to the
  // charts once they are drawn. A reload further down keeps its place.
  useEffect(() => {
    const opening = current.current
    if (opening.id !== null && opening.tab === "latency" && scrollY === 0) revealChartsSoon()
  }, [])
  return [route.id, route.tab, !!route.arrival, go, setTab] as const
}

/** Told as the change under way is on the page: of the page itself, or of cards and table. */
const landing: { page?: () => void; view?: () => void } = {}
function land(part: keyof typeof landing) {
  const done = landing[part]
  delete landing[part]
  if (done) queueMicrotask(done)
}

/**
 * Moving between the list and a node page, or between cards and table. Where the
 * browser has view transitions, the page in view is held as a picture while the
 * next one renders, then fades out as the next fades and rises in (`.route-swap`,
 * index.css): opacity and a transform only, on the compositor. Elsewhere, and
 * with reduced motion, in a React transition, so the page in view stays until
 * the next can render, with no fallback flashing in between.
 */
const MOTION = matchMedia("(prefers-reduced-motion: reduce)")
let routeSwapSeq = 0
function swapPage(change: () => void, part: keyof typeof landing = "page") {
  if (typeof document.startViewTransition !== "function" || MOTION.matches || document.hidden) {
    startTransition(change)
    return
  }
  hush(part === "page" ? 280 : 200)
  const seq = ++routeSwapSeq
  const root = document.documentElement
  root.classList.add("route-swap")
  // The picture of the page in view stays up while React renders the next one
  // in a transition, in slices that leave the main thread free. Its commit
  // ends the wait (`land`), a page's after scrolling and synchronously
  // repainting the header scene canvas; a second at most.
  const swap = document.startViewTransition(
    () =>
      new Promise<void>((resolve) => {
        landing[part] = resolve
        startTransition(change)
        setTimeout(resolve, 1000)
      }),
  )
  void swap.ready.catch(() => {})
  void swap.updateCallbackDone.catch(() => {})
  void swap.finished
    .finally(() => {
      if (routeSwapSeq === seq) root.classList.remove("route-swap")
    })
    .catch(() => {})
}

/** Whether `waiting` has gone on for three seconds, which is as long as the page waits. */
function useOverdue(waiting: boolean): boolean {
  const [over, setOver] = useState(false)
  useEffect(() => {
    if (!waiting) return
    const timer = setTimeout(() => setOver(true), 3000)
    return () => clearTimeout(timer)
  }, [waiting])
  return waiting && over
}

/** Below Tailwind's `lg`, where the head of the page is one column. */
const STACKED = matchMedia("(max-width: 63.9375rem)")
const DARK_MEDIA = matchMedia("(prefers-color-scheme: dark)")
const FORCED = matchMedia("(forced-colors: active)")

/**
 * The visitor's own choice; failing that the operator's `color_mode`; failing
 * that the system's. Only the toggle writes the choice down: persisting the
 * system's answer on load would pin it. The panel at `/admin/` shares this key
 * on one origin, so it holds to the same rule.
 *
 * `mode` is null until the hub's settings arrive. Until then the mode this
 * browser saw last time stands in for it, which is also what src/boot.js
 * paints the first frame with.
 *
 * Under forced colours the system's alone: the page stands on its black or its
 * white, and in the other palette the lines and the strips could not be made out.
 */
function useTheme(mode: Config["color_mode"] | null) {
  const [saved, setSaved] = useState(() => stored("theme"))
  // The last choice made, which the state takes up a frame or more later.
  const wanted = useRef(saved)
  const [remembered] = useState(() => stored("inkpond:mode"))
  const system = useMedia(DARK_MEDIA)
  const forced = useMedia(FORCED)
  const site = mode ?? remembered
  const isDark = (choice: string | null) => (forced ? system : choice ? choice === "dark" : site === "dark" || (site !== "light" && system))
  const dark = isDark(saved)

  // A change from anywhere but the toggle -- the system's, the operator's --
  // switches at once. The toggle's own change has already been applied, inside
  // its ripple, by the time this runs.
  useEffect(() => applyPalette(dark), [dark])
  useEffect(() => {
    if (mode) store("inkpond:mode", mode)
  }, [mode])

  // Light, dark, or nothing written down: then the operator's default, and
  // failing that the system's, which the page follows live.
  const choice: ThemeChoice = saved === "light" || saved === "dark" ? saved : "auto"
  return [
    dark,
    choice,
    (next: ThemeChoice, at: { x: number; y: number }) => {
      const value = next === "auto" ? null : next
      if (value) store("theme", value)
      else {
        try {
          localStorage.removeItem("theme")
        } catch {
          // Then the choice lasts until the page is closed.
        }
      }
      // Of two in quick succession, the first lands with the second's choice
      // rather than its own, which the page would then have followed back.
      wanted.current = value
      transitionPalette(isDark(value), at, () => flushSync(() => setSaved(wanted.current)))
    },
  ] as const
}

/**
 * The palette toggle, holding the palette state itself: a change re-renders this
 * button and nothing else, so the frame the view transition waits on stays short.
 */
function ThemeSwitch({ mode }: { mode: Config["color_mode"] | null }) {
  const [, choice, pick] = useTheme(mode)
  return <ThemeMenu choice={choice} onPick={pick} />
}

export default function App() {
  const [me, setMe] = useState<Me | null>(() => readMeSnapshot<Me>())
  const [meError, setMeError] = useState("")
  const [config, setConfig] = useState<Config | null>(cachedConfig)
  const settings = config ?? DEFAULTS
  const [frame] = useState(readFrame)
  // The latency block's settings, for the cards and the node page (CardPing.tsx).
  const ping = useMemo(
    () => ({ show: settings.show_ping, probes: settings.ping_probes, hours: Number(settings.ping_hours) || 1, rows: frame.strips }),
    [settings.show_ping, settings.ping_probes, settings.ping_hours, frame],
  )
  // Before the list below is asked for, whose arrival starts the first of them.
  useEffect(() => withFill(ping.show && ping.hours === 1), [ping])
  // The scene behind the head of the page: the koi pond or the ghost realm, each
  // in its own palette. The visitor's own choice, else the operator's default
  // (as this browser saw it last, until the settings arrive). Put away, the
  // default icon and default palette are restored.
  const [shown, setShown] = useState(() => stored("inkpond:pond") !== "off")
  const [pickedScene, setPickedScene] = useState(() => stored("inkpond:scene"))
  const [siteScene] = useState(() => stored("inkpond:scene-site"))
  const scene: "pond" | "wraith" =
    pickedScene === "pond" || pickedScene === "wraith" ? pickedScene : (config?.scene ?? (siteScene === "wraith" ? "wraith" : "pond"))
  useEffect(() => {
    if (config) store("inkpond:scene-site", config.scene)
  }, [config])
  const pickScene = (choice: SceneChoice) => {
    // Kept at once: the switch may wait on the engine, and a reload meanwhile
    // would lose the choice.
    store("inkpond:pond", choice === "off" ? "off" : "on")
    if (choice !== "off") store("inkpond:scene", choice)
    const commit = () => {
      setShown(choice !== "off")
      if (choice !== "off") setPickedScene(choice)
    }
    const nextWraith = choice === "wraith" && config?.pond !== false
    const prepare = () =>
      choice === "wraith" ? loadRealmEngine() : choice === "pond" ? loadPondEngine() : undefined
    if (transitionScene(nextWraith, prepare, () => flushSync(commit))) return
    commit()
  }
  // None on a first visit until the settings are in: not the wrong one first.
  const known = !!(config || pickedScene || siteScene)
  const [blind] = useState(!known)
  const activeScene: SceneChoice = config?.pond === false || !shown || !known ? "off" : scene
  const [open, detailTab, navigated, go, setDetailTab] = useNodeRoute()
  // Fallback when View Transitions are unavailable: slide list and footer smoothly
  // when `.tall-scene` changes header height. Scoped to `[activeScene, open]` so
  // 2-second live metric pushes never trigger a synchronous layout read.
  const listRef = useRef<HTMLElement>(null)
  const footRef = useRef<HTMLElement>(null)
  const listTop = useRef<{ scene: SceneChoice; open: number | null; top: number } | null>(null)
  useLayoutEffect(() => {
    const list = listRef.current
    if (!list || !known) return
    const top = list.getBoundingClientRect().top + scrollY
    const was = listTop.current
    listTop.current = { scene: activeScene, open, top }
    if (canCrossFade()) return
    if (!was || was.open !== open || was.scene === activeScene || Math.abs(was.top - top) < 1) return
    if (MOTION.matches) return
    const from = `translateY(${was.top - top}px)`
    for (const el of [list, footRef.current]) {
      el?.animate([{ transform: from }, { transform: "none" }], { duration: 560, easing: "cubic-bezier(0.37, 0, 0.63, 1)" })
    }
  }, [known, activeScene, open])
  // The first time at once (src/boot.js has painted it already, as far as it
  // was known); after that, blended, as a change of light and dark is.
  const sceneSeen = useRef(false)
  useEffect(() => {
    if (!known) return
    applyScene(activeScene === "wraith", sceneSeen.current)
    sceneSeen.current = true
  }, [known, activeScene])
  const iconHref = HAS_SITE_ICON
    ? INITIAL_ICON
    : activeScene === "wraith"
      ? WRAITH_ICON
      : activeScene === "off"
        ? DEFAULT_ICON
        : INITIAL_ICON
  useEffect(() => {
    if (known) syncFavicon(iconHref)
  }, [known, iconHref])
  const rates = useRates(config ? config.live_rates : null)
  const { nodes: listed, fresh, error, closed } = useNodes()
  // An empty snapshot says only that no node is public. And none until the hub
  // has said who is reading and how the page is set up as well: the page is then
  // drawn at once, not a chip or two of it among the blanks. But for an answer
  // that is not to be had: by the live list alone, all there is to see is here.
  const unanswered = useOverdue(fresh && !(me && config)) || (fresh && !!config && !!meError)
  const nodes = ((me && config) || unanswered) && (fresh || listed?.length) ? listed : null
  // A first visit knows nothing of the notice, the overview or the globe, and drew
  // them where they then were not.
  const unset = !(useOverdue(!config) || config)
  // What the list is narrowed to, held here so it survives a visit to a node's
  // page. The order is the visitor's preference and outlives the tab.
  const [filters, setFilters] = useState<Filters>(() => {
    const sort = stored("inkpond:sort")
    return { ...NO_FILTERS, sort: isSortKey(sort) ? sort : "default" }
  })
  useEffect(() => store("inkpond:sort", filters.sort), [filters.sort])
  // Cards or a table: the visitor's own preference.
  const [layout, setLayout] = useState<"cards" | "table">(() => (stored("inkpond:view") === "table" ? "table" : "cards"))
  useEffect(() => store("inkpond:view", layout), [layout])
  useLayoutEffect(() => land("view"), [layout])
  const onView = useCallback((next: "cards" | "table") => {
    if (next === layout) return
    swapPage(() => setLayout(next), "view")
  }, [layout])

  const asking = useRef(false)
  const loadMe = useCallback(() => {
    if (asking.current) return
    asking.current = true
    api<Me>("/me")
      .then((next) => {
        recordMeSnapshot(next)
        setMe(next)
        setMeError("")
      })
      .catch((e: Error) => setMeError(e.message))
      .finally(() => (asking.current = false))
  }, [])
  const [unsure, setUnsure] = useState(false)
  const askConfig = useCallback(() => {
    void loadConfig().then((next) => {
      setConfig((was) => (was && configLost ? was : next))
      setUnsure(configLost)
    })
  }, [])
  // Not to be had as the page opened, either is asked for until it is.
  const lost = !me && !!meError
  useEffect(() => {
    if (!lost && !unsure) return
    return askAgain(() => {
      if (lost) loadMe()
      if (unsure) askConfig()
    })
  }, [lost, unsure, loadMe, askConfig])

  const headRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    loadMe()
    // Requested alongside /me, not after it. It never rejects.
    askConfig()
    // Once the page is up: the node page, the panel, and both scene engines,
    // so neither a click on a card nor a switch of scene waits on the network.
    const runIdle = () => {
      prefetchDetail()
      preloadAdmin()
      preloadPond()
      preloadRealm()
    }
    if (typeof requestIdleCallback === "function") {
      const id = requestIdleCallback(runIdle, { timeout: 1500 })
      return () => cancelIdleCallback(id)
    }
    const timer = setTimeout(runIdle, 600)
    return () => clearTimeout(timer)
  }, [loadMe, askConfig])

  // The status page was closed while this tab was open: re-query, at each refusal,
  // and the effect below sends an anonymous visitor to the panel.
  useEffect(() => {
    if (closed) loadMe()
  }, [closed, loadMe])
  useEffect(() => {
    if (me && !me.public_page && !me.authed) location.href = "/admin/"
  }, [me])

  const sorted = useMemo(() => [...(nodes ?? [])].sort((a, b) => a.sort - b.sort || a.id - b.id), [nodes])
  const selected = sorted.find((n) => n.id === open)
  // An order kept from before the operator hid the toolbar has no control left to undo it.
  const effectiveSort = !settings.show_toolbar || (filters.sort === "ping" && !settings.show_ping) ? "default" : filters.sort
  const pingIds = useMemo(() => sorted.filter((n) => n.cpu_cores > 0 || n.mem_total > 0).map((n) => n.id), [sorted])
  const pingRanks = usePingRanks(pingIds, effectiveSort === "ping" && open === null, ping)
  // The search box answers each key at once; the list it narrows follows a beat
  // behind when there is a lot to redraw. Nothing below is keyed on the typed
  // text itself, only on its deferred copy, so the render a key press makes at
  // once narrows nothing and leaves the overview, the globe and the chips alone.
  const query = useDeferredValue(filters.query)
  const { group, region, status } = filters
  // What the group, the country and the status leave, in order. The overview sums
  // these, not what the search box has found: typing a name does not empty the
  // figures.
  const scoped = useMemo(
    () => narrow(sorted, { group, region, status, sort: effectiveSort, query: "" }, pingRanks, rates),
    [sorted, group, region, status, effectiveSort, pingRanks, rates],
  )
  const searched = useMemo(() => searchNodes(scoped.shown, query), [scoped.shown, query])
  const view = useMemo(() => ({ ...scoped, shown: searched }), [scoped, searched])
  const overview = scoped.shown
  const onFilters = useCallback((choice: FilterChoice) => {
    // Keep search typing synchronous so the controlled input caret never jumps;
    // wrap discrete filter/sort toggles in a transition to keep clicks responsive.
    if ("query" in choice) setFilters(chooseFilters(choice))
    else startTransition(() => setFilters(chooseFilters(choice)))
  }, [])
  const pickRegion = useCallback((region: string | null) => {
    onFilters({ region })
  }, [onFilters])
  // From the globe under the list, which is what the pick changes.
  const pickBelow = useCallback((region: string | null) => {
    onFilters({ region })
    showList()
  }, [onFilters])
  const stacked = useMedia(STACKED)
  const phone = useMedia(PHONE)
  // A tab or a country that has emptied is let go of, so a later one of the
  // same name does not take the page over.
  useEffect(() => {
    if (nodes && (view.group !== filters.group || view.region !== filters.region)) {
      // oxlint-disable-next-line react/set-state-in-effect
      setFilters((f) => (f === filters ? { ...f, group: view.group, region: view.region } : f))
    }
  }, [nodes, view.group, view.region, filters])

  // Until there are any, the page as it was last time, without its figures (lib/frame.ts).
  const blank = nodes === null
  const waiting = useMemo(
    () => (blank ? { frame, size: sizeFor(frame, activeScene, layout), failed: !!error } : null),
    [blank, frame, activeScene, layout, error],
  )
  // Without its heights, those of another window or none at all, what stands below
  // something of unknown height is left out till then: it would only move. But what
  // has been drawn stays: a change of view, of scene or of the window's width meanwhile
  // took the list away, with the button to change it back.
  const headHeight = headFor(frame, activeScene, open)
  const sized = open === null ? !!waiting?.size : !!headHeight
  const [drawn, setDrawn] = useState<number | null>()
  if (sized && drawn !== open) setDrawn(open)
  const bare = !sized && drawn !== open
  const siteName = me ? me.site_name || "Monitor" : frame.name || (unanswered ? "Monitor" : "")
  const priced = settings.show_price && (waiting ? frame.priced : sorted.some((n) => n.price > 0))
  // Of what any visitor sees: an operator's own nodes are not for the next one to count.
  const listedForAll = sorted.filter((n) => n.public !== false)
  useFrame(
    me?.public_page === false ? false
    : waiting || !me ? null
    : open !== null ? (selected && selected.public !== false ? { node: open, scene: activeScene } : null)
    // Nor one with a row on its cards that only the operator's have.
    : view.shown.length < sorted.length || priced !== (settings.show_price && listedForAll.some((n) => n.price > 0)) ? null : {
      name: siteName,
      cards: listedForAll.length,
      regions: new Set(listedForAll.flatMap((n) => (n.country ? [n.country.toUpperCase()] : []))).size,
      priced,
      scene: activeScene,
      view: layout,
      open: (id: number) => listedForAll.some((n) => n.id === id),
      unlisted: listedForAll.length < sorted.length,
    },
  )

  // At once, with all the cards there, where this tab kept the list; of a closed page
  // it does not: then as they come, if the reader has not moved on meanwhile.
  const there = !blank
  useLayoutEffect(() => {
    if (resumed && there && !scrollY && !navigated) returnTo(resumed)
  }, [there, navigated])

  useEffect(() => syncTitle(selected?.name, siteName), [selected?.name, siteName])

  if (lost && !fresh) return (
    <div className="grid min-h-svh place-items-center p-6">
      <EmptyState alert title="状态页加载失败" action={{ label: "重试", onClick: loadMe }}>{meError}</EmptyState>
    </div>
  )

  // The status page is closed and nobody is signed in: redirect to the panel.
  if (me && !me.public_page && !me.authed) return null

  // Whether to show where the nodes are. In one column the globe goes below the
  // list, which it kept off a phone's first screen, and its chips over it, clear
  // of the graves, half of which they covered at the foot of the scene.
  const placed = settings.show_globe && (waiting ? frame.regions > 0 : view.inGroup.some((n) => n.country))
  // On a phone they go into the list's own row of chips instead.
  const regionChips = stacked && placed && (waiting
    ? <RegionsFrame count={frame.regions} height={waiting.size?.chips} globe={false} strip={phone} />
    : <Regions nodes={view.inGroup} selected={view.region} onPick={pickRegion} globe={false} strip={phone} />)
  const primary = settings.primary_currency
  const cost = priced && settings.show_cost
  const notice = settings.notice.trim()
  // Whether there is such a node as the address names is not known yet.
  const seeking = !!waiting || (!selected && !fresh)

  return (
    <PingConfig value={ping}>
    <div className="flex min-h-svh flex-col">
      <TipLayer />
      {/* For the keyboard: past the header, the overview and the globe's
          chips, straight to the nodes. Out of sight until focused, then
          shown at the top left over everything. */}
      {open === null && (
        <a
          href="#list"
          onClick={(e) => {
            // Focus, not only the scroll a fragment gives.
            e.preventDefault()
            showList()
          }}
          className="sr-only rounded-full border bg-popover px-4 py-2 text-sm shadow-sm outline-none focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus-visible:ring-2 focus-visible:ring-focus"
        >
          跳到节点列表
        </a>
      )}
      {/* The head of the page, with its scene behind it: the header, then the
          overview or a node's name. `scene-band` marks it for index.css, which
          gives what is written over a scene colours of its own.
          Above the list, which the header's menus can reach down over. */}
      <div ref={headRef} className={cn("scene-band relative isolate z-10", activeScene === "wraith" && "tall-scene")}>
        {known && <SceneStage hostRef={headRef} late={blind} scene={activeScene} feed={settings.pond_feed} fish={settings.pond_fish} />}
        <header className="relative z-20 mx-auto flex w-full max-w-[82.5rem] items-center gap-1 px-4 py-4 sm:px-6">
          {/* The site name is the way back to the list. The icon follows the
              scene unless the operator has uploaded a site icon in the panel. */}
          <button
            data-pond-avoid=""
            data-pond-dim="box"
            data-sky-dim=""
            className="tap mr-auto -mx-1.5 flex min-w-0 items-center gap-2.5 rounded-md px-1.5 py-1 font-semibold transition-opacity outline-none hover:opacity-70 focus-visible:ring-2 focus-visible:ring-focus"
            onClick={() => go(null)}
          >
            {/* The koi from the page itself: from its address, which the hub has asked after on every visit, it came last of all. */}
            {known ? <img src={iconHref === INITIAL_ICON && !HAS_SITE_ICON ? KOI_ICON : iconHref} alt="" className="size-5 shrink-0" /> : <span className="size-5 shrink-0" />}
            <span className="truncate text-[15px]">{siteName}</span>
          </button>
          <div data-pond-avoid="" data-pond-dim="box" data-sky-dim="" className="flex shrink-0 items-center gap-1">
            <a
              href="/admin/nodes"
              onClick={openAdmin}
              onPointerEnter={preloadAdmin}
              onFocus={preloadAdmin}
              className={cn(
                "tap inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-sm whitespace-nowrap sm:h-8 text-muted-foreground transition-colors outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-focus",
                !me && !unanswered && "invisible",
              )}
            >
              <DoorIcon className="size-4" />
              {me?.authed ? "后台" : "登录"}
            </a>
            <span className="mx-1 h-4 w-px bg-border" aria-hidden />
            {settings.pond && (
              <span className={cn("contents", !known && "invisible")}>
                <SceneMenu choice={shown ? scene : "off"} scene={scene} onPick={pickScene} />
              </span>
            )}
            <ThemeSwitch mode={config?.color_mode ?? null} />
          </div>
        </header>

        {notice && (
          <div className="relative mx-auto w-full max-w-[82.5rem] px-4 sm:px-6">
            {/* The operator's words to every visitor. Plain text, as typed. */}
            <Card className="items-start gap-2.5 bg-card px-4 py-3 text-sm">
              <RippleIcon className="mt-0.5 size-4 shrink-0 text-marker" />
              <p className="min-w-0 leading-relaxed break-words whitespace-pre-wrap">{notice}</p>
            </Card>
          </div>
        )}

        {unset ? null : open !== null ? (
          seeking ? <NodeHeadFrame height={headHeight} onBack={() => go(null)} /> : selected ? <NodeHead node={selected} onBack={() => go(null)} /> : <div className="h-28" />
        ) : (
          <Hero
            waiting={waiting}
            nodes={overview}
            scope={view.inGroup}
            region={view.region}
            onRegion={pickRegion}
            onOpen={go}
            onPrefetch={prefetchDetail}
            summary={settings.show_summary}
            globe={placed && !stacked}
            cost={cost}
            rates={rates}
            primary={primary}
          />
        )}
      </div>

      {/* `nodes`: where the skip link lands; focusable by script only. */}
      <main ref={listRef} id="nodes" tabIndex={-1} className="mx-auto w-full max-w-[82.5rem] flex-1 scroll-mt-4 px-4 pb-10 outline-none sm:px-6">
        {/* The list page's title, for a screen reader's outline; a node page
            has the node's name (NodeHead). */}
        {open === null && <h1 className="sr-only">{siteName || "Monitor"} · 节点列表</h1>}
        {/* Seen as well where there is nothing else to say so, and it goes on. */}
        <p
          role="status"
          style={{ animationDelay: "600ms" }}
          className={unset || (waiting && bare && !settings.show_summary) ? "wait text-sm text-muted-foreground" : "sr-only"}
        >
          {waiting && !error ? "正在加载…" : ""}
        </p>
        <div key={open === null ? "list" : "detail"} className={cn("space-y-5", navigated && "route-main-enter")}>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

        {open !== null ? (
          seeking ? (
            !bare && <Card className="flex-col bg-card p-4 sm:p-6">{detailPlace}</Card>
          ) : selected ? (
            <Card className="flex-col bg-card p-4 sm:p-6">
              <Detail
                node={selected}
                historyDays={me?.history_days ?? 7}
                price={settings.show_price}
                rates={rates}
                primary={primary}
                tab={detailTab}
                onTab={setDetailTab}
              />
            </Card>
          ) : (
            <div className="py-10">
              <EmptyState icon={SearchIcon} title="找不到这个节点" action={{ label: "返回全部节点", onClick: () => go(null), icon: BackIcon }}>
                它可能已被删除，或没有设为公开。
              </EmptyState>
            </div>
          )
        ) : waiting && bare ? null : (
          <>
          {!phone && regionChips}
          <NodeList
            phone={phone}
            regions={phone && regionChips}
            waiting={waiting}
            opening={!navigated && !resumed}
            nodes={sorted}
            authed={!!me?.authed}
            groups={view.groups}
            ungrouped={view.ungrouped}
            group={view.group}
            shown={view.shown}
            counts={view.counts}
            filters={filters}
            onFilters={onFilters}
            onOpen={go}
            onPrefetch={prefetchDetail}
            toolbar={settings.show_toolbar}
            price={settings.show_price}
            ping={settings.show_ping}
            rates={rates}
            primary={primary}
            view={layout}
            onView={onView}
          />
          {stacked && placed && !waiting && (
            <div className="pt-6">
              <Regions nodes={view.inGroup} selected={view.region} onPick={pickBelow} chips={false} />
            </div>
          )}
          </>
        )}
        </div>
      </main>

      <footer ref={footRef} className="mx-auto w-full max-w-[82.5rem] px-4 pt-4 pb-10 text-center text-xs text-muted-foreground sm:px-6">
        {settings.footer.trim() && <p className="mb-1 break-words">{settings.footer.trim()}</p>}
        {/* What the amounts of the overview and the list are counted at. */}
        {open === null && priced && <p className="tnum mb-1">{rateLine(rates)}</p>}
        <p>
          <a className="rounded-xs outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-focus" href="https://github.com/monitor-probe/monitor" target="_blank" rel="noreferrer">Monitor</a>
          <span className="mx-1.5 opacity-50">·</span>
          锦鲤来自{" "}
          <a className="rounded-xs outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-focus" href="https://github.com/stqfdyr/ascii-pond" target="_blank" rel="noreferrer">ascii-pond</a>
          <span className="mx-1.5 opacity-50">·</span>
          幽灵来自{" "}
          <a className="rounded-xs outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-focus" href="https://github.com/Ethan2258/ascii-ghost" target="_blank" rel="noreferrer">ascii-ghost</a>
        </p>
      </footer>
    </div>
    </PingConfig>
  )
}
