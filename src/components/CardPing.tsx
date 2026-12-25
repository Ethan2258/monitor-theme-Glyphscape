import { createContext, memo, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"

import { history, Unwanted } from "@/lib/api"
import { cancelIntentPrefetch, onIntentDown, onIntentEnter } from "@/lib/detail-cache"
import { useHubOffset } from "@/lib/clock"
import { pct } from "@/lib/format"
import { blockTier, pickProbes, recent, shortNames, usual, type Tone } from "@/lib/latency"
import { cn } from "@/lib/utils"

/**
 * Each node's latency to a few probes -- 电信, 联通, 移动 by default -- on its
 * card and on its page: the latest round trip, a strip of the last hour (or
 * whatever the operator picked) coloured by how each stretch compares with the
 * line when it is clear (lib/latency.ts), and the window's loss. Asked for in
 * issue #2: "which hours were slowest".
 *
 * One history query per node and window, `series=ping`, queued with every
 * other (`history` in api.ts), asked only once the card is on screen, kept a
 * minute, and shared by the card and the page. And one a node for the last day,
 * in half-hours, which says what clear is: kept an hour.
 */

type PingPoint = { task_id: number; ts: number; latency: number | null; loss?: number }
type PingData = { ping?: PingPoint[]; probes?: Record<string, string>; loss?: Record<string, number> }

export type PingSettings = { show: boolean; probes: string; hours: number }
export const PingConfig = createContext<PingSettings>({ show: false, probes: "", hours: 1 })

/** How many blocks the strip is drawn in. */
const SLOTS = 30
/** How long an answer is kept before the card asks again, */
const FRESH = 60_000
/** and how often it looks whether that is over. */
const TICK = FRESH / 4

type Usual = Record<string, number | null>
/** `usual`: undefined until the day is in, null where it could not be had. */
type Entry = { data: PingData | null; at: number; failed: boolean; usual?: Usual | null }
const cache = new Map<string, Entry>()
const listeners = new Map<string, Set<() => void>>()
const anyListeners = new Set<() => void>()
const inflight = new Set<string>()
let cacheVersion = 0
/**
 * What each line of a node does when clear, by probe. Kept from visit to visit,
 * for a day: asked anew on each, the strips came up grey and took their colours
 * a moment later, and the head of the page waited for its chart behind them.
 */
const DAYS_KEY = "inkpond:clear"
const days = new Map<number, { at: number; usual: Usual | null }>()
try {
  for (const [id, day] of JSON.parse(localStorage.getItem(DAYS_KEY) ?? "[]")) {
    if (Date.now() - day.at < 24 * 60 * FRESH) days.set(id, day)
  }
} catch {
  // Storage closed, or not ours to read: asked for like the first time.
}
const EMPTY_RANKS: ReadonlyMap<number, number | null> = new Map()

// How many cards near the screen, and sorts by latency, want each key now. A
// query queued for a key no one wants by its turn is dropped (`history`), and
// asked for again if its card comes back.
const wanting = new Map<string, number>()
function want(key: string) {
  wanting.set(key, (wanting.get(key) ?? 0) + 1)
  return () => {
    const n = (wanting.get(key) ?? 1) - 1
    if (n > 0) wanting.set(key, n)
    else wanting.delete(key)
  }
}

// The latency order follows the answers once a second at most: sorting by
// latency asks for every node, and each answer re-sorted the whole list.
let rankedAt = 0
let rankTimer: ReturnType<typeof setTimeout> | null = null
function ranksChanged() {
  if (rankTimer) return
  rankTimer = setTimeout(() => {
    rankTimer = null
    rankedAt = Date.now()
    cacheVersion++
    anyListeners.forEach((fn) => fn())
  }, Math.max(0, rankedAt + 1000 - Date.now()))
}

function load(id: number, hours: number) {
  const key = `${id}:${hours}`
  const have = cache.get(key)
  if (inflight.has(key) || (have && Date.now() - have.at < FRESH)) return
  inflight.add(key)
  const done = (entry: Entry) => {
    inflight.delete(key)
    cache.set(key, entry)
    listeners.get(key)?.forEach((fn) => fn())
    ranksChanged()
  }
  history<PingData>(`/nodes/${id}/metrics?series=ping&hours=${hours}&points=${SLOTS * 2}`, { wanted: () => wanting.has(key) })
    .then((data) => {
      // A strip of a whole day has its usual in it.
      const whole = hours >= 24
      done({ data, at: Date.now(), failed: false, usual: whole ? null : days.get(id)?.usual })
      if (!whole && data.ping?.length) loadDay(id, key)
    })
    .catch((e: unknown) => {
      if (e instanceof Unwanted) inflight.delete(key)
      // A failure is kept no longer than till the next look, and what came before stays shown.
      else done({ data: have?.data ?? null, at: Date.now() - FRESH + TICK / 2, failed: true, usual: have?.usual })
    })
}

/**
 * The last day of node `id`, for what its lines do when clear. After the strip
 * rather than with it: the strips of the cards in view come first, and take
 * their colours a moment later.
 */
function loadDay(id: number, key: string) {
  const have = days.get(id)
  if (inflight.has(`${id}`) || (have && Date.now() - have.at < (have.usual ? 60 : 1) * FRESH)) return
  inflight.add(`${id}`)
  const done = (found: Usual | null) => {
    const usual = found ?? have?.usual ?? null
    days.set(id, { at: Date.now(), usual })
    try {
      localStorage.setItem(DAYS_KEY, JSON.stringify([...days]))
    } catch {
      // Full, or closed: it holds for this visit.
    }
    const entry = cache.get(key)
    if (entry) cache.set(key, { ...entry, usual })
    listeners.get(key)?.forEach((fn) => fn())
  }
  history<PingData>(`/nodes/${id}/metrics?series=ping&hours=24&points=48`, {
    // With yesterday's to go by, this can wait till everything else is in.
    rank: have?.usual ? "low" : "normal",
    wanted: () => wanting.has(key),
  })
    .then(({ ping = [] }) => {
      const by: Record<string, (number | null)[]> = {}
      for (const p of ping) (by[p.task_id] ??= []).push(p.latency)
      done(Object.fromEntries(Object.entries(by).map(([task, answers]) => [task, usual(answers)])))
    })
    .catch((e: unknown) => {
      if (!(e instanceof Unwanted)) done(null)
    })
    .finally(() => inflight.delete(`${id}`))
}

/**
 * The latency history of node `id`, asked for while `active` and refreshed each
 * minute. Pauses while the tab is hidden and catches up immediately on return.
 */
export function useNodePing(id: number, hours: number, active: boolean): Entry | undefined {
  const key = `${id}:${hours}`
  const entry = useSyncExternalStore(
    (notify) => {
      let set = listeners.get(key)
      if (!set) listeners.set(key, (set = new Set()))
      set.add(notify)
      return () => set.delete(notify)
    },
    () => cache.get(key),
  )
  useEffect(() => {
    if (!active) return
    const unwant = want(key)
    const refresh = () => {
      if (!document.hidden) load(id, hours)
    }
    refresh()
    const timer = setInterval(refresh, TICK)
    document.addEventListener("visibilitychange", refresh)
    return () => {
      unwant()
      clearInterval(timer)
      document.removeEventListener("visibilitychange", refresh)
    }
  }, [id, hours, active, key])
  return entry
}

/**
 * Mean latest round trip (ms) per node for latency sorting, or Infinity when
 * every chosen probe timed out. Idle (zero subscriptions / fetches) unless `active`.
 */
export function usePingRanks(ids: number[], active: boolean, settings: PingSettings): ReadonlyMap<number, number | null> {
  const { show, probes, hours } = settings
  const enabled = active && show
  const offset = useHubOffset()
  const version = useSyncExternalStore(
    (notify) => {
      if (!enabled) return () => {}
      anyListeners.add(notify)
      return () => anyListeners.delete(notify)
    },
    () => (enabled ? cacheVersion : 0),
  )
  const idsKey = enabled ? ids.join(",") : ""
  useEffect(() => {
    if (!enabled || !idsKey) return
    const unwant = idsKey.split(",").map((raw) => want(`${raw}:${hours}`))
    const loadAll = () => {
      if (document.hidden) return
      for (const raw of idsKey.split(",")) load(Number(raw), hours)
    }
    loadAll()
    const timer = setInterval(loadAll, TICK)
    document.addEventListener("visibilitychange", loadAll)
    return () => {
      unwant.forEach((fn) => fn())
      clearInterval(timer)
      document.removeEventListener("visibilitychange", loadAll)
    }
  }, [enabled, idsKey, hours])

  return useMemo(() => {
    if (!enabled || !idsKey) return EMPTY_RANKS
    // `version` forces recalculation whenever any cached probe entry settles.
    void version
    const map = new Map<number, number | null>()
    for (const raw of idsKey.split(",")) {
      const id = Number(raw)
      const entry = cache.get(`${id}:${hours}`)
      const lines = probeLines(entry, probes, hours, offset)
      if (!lines.length) continue
      const answered = lines.map((l) => l.latest).filter((v): v is number => typeof v === "number")
      const timeouts = lines.filter((l) => l.latest === null).length
      if (answered.length) {
        // Penalise timed-out probes so a dropped slowest carrier never ranks a
        // partially broken node ahead of a healthy one.
        const mean = answered.reduce((sum, v) => sum + v, 0) / answered.length
        map.set(id, timeouts * 10_000 + mean)
      } else if (timeouts > 0) {
        map.set(id, Infinity)
      }
    }
    return map
  }, [enabled, idsKey, version, probes, hours, offset])
}

export type ProbeLine = {
  id: number
  name: string
  /** Latest round trip in ms, null for a timeout, undefined when no samples exist in the window. */
  latest: number | null | undefined
  loss: number
  /** One block per slot: its median, null for a timeout, undefined for no data. */
  slots: (number | null | undefined)[]
  /** Window start timestamp in unix seconds, for per-slot tooltips. */
  start: number
  /** Its round trip when clear, over the last day (`usual`); undefined until that is in, null for a line that never answered. */
  clear: number | null | undefined
}

const median = (xs: number[]) => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  return s.length % 2 ? s[s.length >> 1] : (s[(s.length >> 1) - 1] + s[s.length >> 1]) / 2
}

/**
 * The chosen probes' lines over `hours`, ending now, in SLOTS blocks. The
 * samples carry the hub's stamps, so its now: the browser's and `offset` ms.
 */
export function probeLines(entry: Entry | undefined, wanted: string, hours: number, offset: number): ProbeLine[] {
  const { probes, ping, loss } = entry?.data ?? {}
  if (!entry || !probes || !ping) return []
  const end = (Date.now() + offset) / 1000
  const span = hours * 3600
  const start = end - span
  return pickProbes(probes, wanted).map(([id, name]) => {
    const rows = ping.filter((p) => p.task_id === id).sort((a, b) => a.ts - b.ts)
    const buckets: (number | null)[][] = Array.from({ length: SLOTS }, () => [])
    for (const r of rows) {
      const i = Math.floor(((r.ts - start) / span) * SLOTS)
      if (i >= 0 && i < SLOTS) buckets[i].push(r.latency)
    }
    const slots = buckets.map((b) => {
      if (!b.length) return undefined
      const answered = b.filter((v): v is number => v !== null)
      return answered.length ? median(answered) : null
    })
    // None when the last is old: a node gone offline 50 minutes into an hour
    // read its last answer as current, and sorted with the fastest.
    const last = recent(rows[rows.length - 1], end, span / SLOTS)
    return {
      id,
      name,
      latest: last ? last.latency : undefined,
      loss: loss?.[id] ?? 0,
      slots,
      start,
      // By the window's own where the day has none: it could not be had, or the probe is new.
      clear: entry.usual === undefined ? undefined : (entry.usual?.[id] ?? usual(rows.map((r) => r.latency))),
    }
  })
}

// A block's colour (lib/latency.ts), faint and deep, as classes: literal, for
// Tailwind to find. The deep one leans towards the next colour up: a deeper green
// read as healthier than the usual one, and it stands for a slower stretch.
const TONES: Record<Tone, [faint: string, deep: string]> = {
  ok: ["bg-online/70", "bg-[color-mix(in_srgb,var(--online)_45%,var(--warn))]/80"],
  warn: ["bg-warn/80", "bg-[color-mix(in_srgb,var(--warn)_55%,var(--hot))]/85"],
  hot: ["bg-hot/80", "bg-hot"],
  timeout: ["bg-hot", "bg-hot"],
  plain: ["bg-foreground/25", "bg-foreground/25"],
  none: ["bg-foreground/10", "bg-foreground/10"],
}

function shade(v: number | null | undefined, clear: ProbeLine["clear"]): string {
  const { tone, depth } = blockTier(v, clear)
  return TONES[tone][depth ? 1 : 0]
}

/** The latest reading's own: ink while the line is about as it is when clear, the strip's colour once it is not. */
function latencyTone({ latest, clear }: ProbeLine): string {
  const { tone } = blockTier(latest, clear)
  return tone === "none" ? "text-muted-foreground" : tone === "warn" ? "text-warn" : tone === "hot" || tone === "timeout" ? "text-hot" : ""
}

function lossTone(loss: number): string {
  if (loss >= 10) return "text-hot"
  if (loss >= 3) return "text-warn"
  return "text-muted-foreground"
}

/** The strip in words, for a screen reader: what the colours show at a glance. */
const spoken = (lines: ProbeLine[]) =>
  lines.map((l) => `${l.name} ${ms(l.latest)}${typeof l.clear === "number" ? `，顺畅时 ${ms(l.clear)}` : ""}${l.loss >= 1 ? `，丢包 ${l.loss.toFixed(1)} %` : ""}`).join("；")
const ms = (v: number | null | undefined) => (v === undefined ? "—" : v === null ? "超时" : v < 1 ? "<1 ms" : `${Math.round(v)} ms`)

function hhmm(sec: number): string {
  const d = new Date(sec * 1000)
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`
}

// The card's three columns, shared by its rows so the strips line up: the
// longest name, at most, then the strip with all the room there is, then the
// figure, held wide enough for "111 ms 丢 12 %" that one more digit moves nothing.
// A browser without subgrid (Chrome before 117) gets the same three, set.
const PING_GRID = "grid grid-cols-[fit-content(5.5rem)_minmax(0,1fr)_minmax(5.25rem,auto)] gap-x-3 gap-y-1.5"
const PING_ROW =
  "col-span-3 grid grid-cols-[3.25rem_minmax(0,1fr)_5.75rem] items-center gap-x-3 supports-[grid-template-columns:subgrid]:grid-cols-subgrid"

/** A probe's row: name, strip, latest, loss. */
function ProbeRow({ line, hours }: { line: ProbeLine; hours: number }) {
  const step = (hours * 3600) / SLOTS
  const summary = `最近 ${hours} 小时${line.loss > 0 ? ` · 丢包 ${line.loss.toFixed(1)} %` : ""}${typeof line.clear === "number" ? `\n顺畅时 ${ms(line.clear)}（近一天最快的一成）` : ""}\n绿：和顺畅时差不多 · 黄：明显变慢 · 红：慢很多或超时`
  return (
    <div className={`${PING_ROW} text-xs`}>
      <span className="truncate text-muted-foreground transition-colors group-hover/ping:text-foreground" data-tip={`${line.name} · ${summary}`}>{line.name}</span>
      {/* No hint of its own, and no gaps to fall into: the 1 px hairline after
          each bar is the slot's own padding, which its colour stops short of,
          so a pointer sweeping across goes slot to slot. One element a slot:
          a bar inside each made these two thirds of a card's elements, and
          every change of palette restyles them all. */}
      <span
        className="keep-colors -mr-px flex h-2.5 min-w-0"
        role="img"
        aria-label={`${line.name} 最近 ${hours} 小时延迟，和这条线顺畅时比：绿差不多，黄明显变慢，红慢很多或超时`}
      >
        {line.slots.map((v, i) => (
          <span
            key={i}
            // The right corners a pixel more: the padding takes that much off.
            className={cn("h-full min-w-0 flex-1 rounded-l-[1px] rounded-r-[2px] bg-clip-content pr-px", shade(v, line.clear))}
            data-tip={`${hhmm(line.start + i * step)} · ${v === undefined ? "无数据" : ms(v)}`}
          />
        ))}
      </span>
      <span className={cn("tnum text-right whitespace-nowrap", latencyTone(line))} data-tip={summary}>
        {ms(line.latest)}
        {line.loss >= 1 && <span className={cn("ml-1 text-[10px]", lossTone(line.loss))}>丢 {pct(Math.round(line.loss))}</span>}
      </span>
    </div>
  )
}

export type OpenNode = (id: number, tab?: "resources" | "latency") => void

// One shared observer for every card and table row on the page, instead of
// allocating a separate IntersectionObserver per node while scrolling.
let nearObserver: IntersectionObserver | null = null
const nearCallbacks = new WeakMap<Element, (near: boolean) => void>()
function observeNear(el: Element, onChange: (near: boolean) => void): () => void {
  if (!nearObserver) {
    nearObserver = new IntersectionObserver(
      (entries) => {
        for (const e of entries) nearCallbacks.get(e.target)?.(e.isIntersecting)
      },
      { rootMargin: "200px" },
    )
  }
  nearCallbacks.set(el, onChange)
  nearObserver.observe(el)
  return () => {
    nearCallbacks.delete(el)
    nearObserver?.unobserve(el)
  }
}

/**
 * The card's latency block: asks once the card nears the screen, draws
 * nothing for a node without probes, and keeps its height while it loads so
 * the card does not grow under the reader. Clicking opens the latency tab.
 */
export const CardPing = memo(function CardPing({ id, onOpen }: { id: number; onOpen?: OpenNode }) {
  const { show, probes, hours } = useContext(PingConfig)
  const box = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    if (!show || !box.current) return
    return observeNear(box.current, setNear)
  }, [show])
  const entry = useNodePing(id, hours, show && near)
  const offset = useHubOffset()
  // Of the entry, not its data alone: after a failed refresh the data is the
  // same, but its last reading may by now be too old to stand as the current one.
  const lines = useMemo(
    () => (show ? probeLines(entry, probes, hours, offset) : []),
    [show, entry, probes, hours, offset],
  )
  if (!show) return null
  // Answered with no probes at all: nothing to show, and no space kept, a later
  // refresh that failed included.
  if (entry && (!entry.failed || entry.data) && lines.length === 0) return <div ref={box} />
  const clickable = !!onOpen && lines.length > 0
  return (
    <div ref={box} className="mt-3 border-t pt-2">
      <div
        role={clickable ? "button" : undefined}
        tabIndex={clickable ? 0 : undefined}
        data-ping-open={clickable ? "" : undefined}
        aria-label={clickable ? `网络延迟：${spoken(lines)}。查看延迟图表` : undefined}
        onPointerEnter={clickable ? (e) => { e.stopPropagation(); onIntentEnter(e.pointerType, id, "latency") } : undefined}
        onPointerLeave={clickable ? () => cancelIntentPrefetch(id, "latency") : undefined}
        onPointerDown={clickable ? (e) => { e.stopPropagation(); onIntentDown(e.pointerType, e.button, id, "latency") } : undefined}
        onClick={clickable ? (e) => { e.stopPropagation(); onOpen(id, "latency") } : undefined}
        onKeyDown={clickable ? (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault()
            e.stopPropagation()
            onOpen(id, "latency")
          }
        } : undefined}
        className={cn(
          PING_GRID,
          "rounded-md pt-1",
          clickable && "group/ping -mx-1.5 -mb-1 cursor-pointer px-1.5 pb-1 transition-colors outline-none hover:bg-secondary/50 focus-visible:ring-2 focus-visible:ring-focus",
        )}
      >
        {lines.length
          ? lines.map((l) => <ProbeRow key={l.id} line={l} hours={hours} />)
          : entry?.failed
          // At the height of the rows it stands for.
          ? <p className="col-span-3 flex h-15 items-center text-xs text-muted-foreground">延迟暂时读取不到，稍后自动重试</p>
          : [0, 1, 2].map((i) => (
              <div key={i} className={`${PING_ROW} h-4`} aria-hidden>
                <span className="h-2.5 w-6 rounded bg-muted" />
                <span className="h-2.5 rounded bg-muted/60" />
                <span className="h-2.5 rounded bg-muted" />
              </div>
            ))}
      </div>
    </div>
  )
})

/**
 * A table row's latency cell: the first three chosen probes' latest round
 * trips, each over what tells its name from the others'; the column's heading
 * gives the unit, and the hint every probe in full. Asks once the row nears the
 * screen.
 */
export const PingCell = memo(function PingCell({ id, onOpen }: { id: number; onOpen?: OpenNode }) {
  const { show, probes, hours } = useContext(PingConfig)
  const box = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    if (!show || !box.current) return
    return observeNear(box.current, setNear)
  }, [show])
  const entry = useNodePing(id, hours, show && near)
  const offset = useHubOffset()
  // Of the entry, not its data alone: after a failed refresh the data is the
  // same, but its last reading may by now be too old to stand as the current one.
  const lines = useMemo(
    () => (show ? probeLines(entry, probes, hours, offset) : []),
    [show, entry, probes, hours, offset],
  )
  const first = lines.slice(0, 3)
  const names = shortNames(first.map((l) => l.name))
  const clickable = !!onOpen && lines.length > 0
  const cellTip = lines.length
    ? `${lines.map((l) => `${l.name} ${ms(l.latest)}${l.loss >= 1 ? ` · 丢包 ${l.loss.toFixed(1)} %` : ""}`).join("\n")}${clickable ? "\n点击查看延迟图表" : ""}`
    : undefined
  return (
    <div
      ref={box}
      role={clickable ? "button" : undefined}
      tabIndex={clickable ? 0 : undefined}
      data-ping-open={clickable ? "" : undefined}
      aria-label={clickable ? `网络延迟：${spoken(lines)}。查看延迟图表` : undefined}
      data-tip={cellTip}
      onPointerEnter={clickable ? (e) => { e.stopPropagation(); onIntentEnter(e.pointerType, id, "latency") } : undefined}
      onPointerLeave={clickable ? () => cancelIntentPrefetch(id, "latency") : undefined}
      onPointerDown={clickable ? (e) => { e.stopPropagation(); onIntentDown(e.pointerType, e.button, id, "latency") } : undefined}
      onClick={clickable ? (e) => { e.stopPropagation(); onOpen(id, "latency") } : undefined}
      onKeyDown={clickable ? (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault()
          e.stopPropagation()
          onOpen(id, "latency")
        }
      } : undefined}
      className={cn(
        "tnum min-w-0 text-xs",
        clickable && "group/ping -mx-1.5 cursor-pointer rounded-md px-1.5 py-1 transition-colors outline-none hover:bg-card hover:ring-1 hover:ring-border dark:hover:bg-secondary focus-visible:ring-2 focus-visible:ring-focus",
      )}
    >
      {!show ? null : lines.length ? (
        <div className={cn("flex", lines.length > 3 ? "gap-x-2" : "gap-x-3")}>
          {first.map((l, i) => (
            <span key={l.id} className="min-w-0 flex-1">
              <span className={cn("block truncate", latencyTone(l))}>
                {l.latest === undefined ? "—" : l.latest === null ? "超时" : l.latest < 1 ? "<1" : Math.round(l.latest)}
              </span>
              {/* On two lines where one will not hold what tells it apart: "北京 / 电信". */}
              <span className="mt-0.5 line-clamp-2 font-sans text-[11px] [word-spacing:normal] text-balance wrap-anywhere text-muted-foreground transition-colors group-hover/ping:text-foreground">{names[i]}</span>
            </span>
          ))}
          {lines.length > 3 && <span className="mt-4.5 shrink-0 text-[11px] text-muted-foreground">+{lines.length - 3}</span>}
        </div>
      ) : (
        <span className="text-muted-foreground">{entry ? "—" : "…"}</span>
      )}
    </div>
  )
})

/** Colored inline summary of probe lines, optionally clickable to jump to the latency tab. */
export function PingSummaryLines({ lines, onClick, onIntent }: { lines: ProbeLine[]; onClick?: () => void; onIntent?: () => void }) {
  if (!lines.length) return null
  const content = lines.map((l, i) => (
    // Whole on a line of its own before it breaks; the name breaks, never the
    // figure. Set apart by space alone: on a phone each has a line to itself,
    // where a dot between them was left hanging at its end.
    <span key={l.id} className="max-w-full wrap-anywhere">
      <span className="text-muted-foreground">{l.name} </span>
      <span className="whitespace-nowrap">
        <span className={latencyTone(l)}>{ms(l.latest)}</span>
        {i < lines.length - 1 && <span className="sr-only">，</span>}
      </span>
    </span>
  ))
  // A flex line, whose baseline is its first row's: the label stays beside that.
  const row = "inline-flex max-w-full flex-wrap gap-x-4"
  if (!onClick) return <span className={row}>{content}</span>
  return (
    <button
      type="button"
      onPointerEnter={onIntent}
      onFocus={onIntent}
      onClick={onClick}
      data-tip="查看网络延迟图表"
      className={cn(row, "touch:relative touch:-my-3 touch:py-3 cursor-pointer rounded-sm text-left outline-none hover:underline hover:decoration-border hover:underline-offset-4 focus-visible:ring-2 focus-visible:ring-focus")}
    >
      {content}
    </button>
  )
}
