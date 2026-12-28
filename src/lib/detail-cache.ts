import { history, Unwanted } from "./api.ts"

export type DetailPoint = {
  ts: number
  cpu: number
  mem_used: number
  disk_used: number
  net_rx: number
  net_tx: number
  cpu_max?: number
  net_rx_max?: number
  net_tx_max?: number
  minutes?: number
  swap_used?: number
  tcp?: number
  udp?: number
  procs?: number
}

export type DetailPingPoint = {
  task_id: number
  ts: number
  latency: number | null
  band?: [number, number]
  loss?: number
}

export type DetailHistory = {
  metrics: DetailPoint[]
  ping: DetailPingPoint[]
  probes: Record<string, string>
  loss?: Record<string, number>
  step?: number
}

export type DetailTabKey = "resources" | "latency"

export type LoadedDetail = {
  node: number
  hours: number
  attempt: number
  history: DetailHistory
  failed: string
  at: number
}

export const EMPTY_HISTORY: DetailHistory = { metrics: [], ping: [], probes: {} }

const HISTORY_CACHE = new Map<string, LoadedDetail>()
const HISTORY_CACHE_MAX = 16

type InflightEntry = {
  promise: Promise<DetailHistory>
  refs: number
}
const INFLIGHT = new Map<string, InflightEntry>()

const cacheKey = (nodeId: number, tab: DetailTabKey, hours: number) => `${nodeId}:${tab}:${hours}`

export function estimateDetailPoints(tab: DetailTabKey, hours: number, measuredWidth?: number): number {
  const vw = typeof innerWidth === "number" ? innerWidth : 1280
  // In rem, as the page's own breakpoints are.
  const from = (rem: number) => (typeof matchMedia === "function" ? matchMedia(`(min-width: ${rem}rem)`).matches : vw >= rem * 16)
  const root = typeof document === "object" ? parseFloat(getComputedStyle(document.documentElement).fontSize) : 16
  const across = measuredWidth || Math.max(200, Math.min(vw, 82.5 * root) - (from(40) ? 6.125 : 4.125) * root)
  const panel = tab === "resources" && from(64) ? (across - 2.5 * root) / 2 : across
  const per = tab === "resources" && hours >= 24 ? 2 : 1
  return Math.min(1440, Math.max(60, Math.round(panel / per)))
}

/** Pure side-effect-free lookup safe to call during render (does not touch LRU order). */
export function peekHistoryCache(nodeId: number, tab: DetailTabKey, hours: number): LoadedDetail | undefined {
  return HISTORY_CACHE.get(cacheKey(nodeId, tab, hours))
}

export function readHistoryCache(nodeId: number, tab: DetailTabKey, hours: number): LoadedDetail | undefined {
  const key = cacheKey(nodeId, tab, hours)
  const hit = HISTORY_CACHE.get(key)
  if (!hit) return undefined
  HISTORY_CACHE.delete(key)
  HISTORY_CACHE.set(key, hit)
  return hit
}

export function writeHistoryCache(tab: DetailTabKey, entry: LoadedDetail) {
  if (entry.failed) return
  const key = cacheKey(entry.node, tab, entry.hours)
  HISTORY_CACHE.delete(key)
  HISTORY_CACHE.set(key, entry)
  if (HISTORY_CACHE.size > HISTORY_CACHE_MAX) {
    const oldest = HISTORY_CACHE.keys().next().value
    if (oldest !== undefined) HISTORY_CACHE.delete(oldest)
  }
}

/**
 * Fetches or attaches to an in-flight history query for `(nodeId, tab, hours)`.
 * Callers receive a `release()` callback; if every caller releases before the
 * queue starts the request, `history()` drops it with `Unwanted`.
 */
export function acquireDetailHistory(
  nodeId: number,
  tab: DetailTabKey,
  hours: number,
  measuredWidth?: number,
): { promise: Promise<DetailHistory>; release: () => void } {
  const key = cacheKey(nodeId, tab, hours)
  let entry = INFLIGHT.get(key)
  if (entry) {
    entry.refs++
  } else {
    const points = estimateDetailPoints(tab, hours, measuredWidth)
    const series = tab === "latency" ? "ping" : "metrics"
    const created: InflightEntry = {
      refs: 1,
      promise: Promise.resolve(EMPTY_HISTORY),
    }
    created.promise = history<DetailHistory>(
      `/nodes/${nodeId}/metrics?hours=${hours}&points=${points}&series=${series}`,
      {
        rank: "high",
        wanted: () => {
          if (created.refs > 0) return true
          // Given up now, not once its promise has settled: a page opened in
          // between would join a request that is never sent.
          if (INFLIGHT.get(key) === created) INFLIGHT.delete(key)
          return false
        },
      },
    )
      .then((answer) => {
        writeHistoryCache(tab, { node: nodeId, hours, attempt: 0, history: answer, failed: "", at: Date.now() })
        return answer
      })
      .finally(() => {
        if (INFLIGHT.get(key) === created) INFLIGHT.delete(key)
      })
    INFLIGHT.set(key, created)
    entry = created
  }
  const activeEntry = entry
  let released = false
  return {
    promise: activeEntry.promise,
    release: () => {
      if (released) return
      released = true
      activeEntry.refs = Math.max(0, activeEntry.refs - 1)
    },
  }
}

/**
 * Warms the cache for `(nodeId, tab, hours)` ahead of navigation or tab switch.
 * Returns a cancellation function that drops queued-but-unstarted prefetches.
 */
export function prefetchDetailHistory(nodeId: number, tab: DetailTabKey = "resources", hours = 6): () => void {
  const hit = HISTORY_CACHE.get(cacheKey(nodeId, tab, hours))
  const every = Math.max(60, hit?.history.step ?? 60) * 1_000
  if (hit && Date.now() - hit.at < every) return () => {}
  const { promise, release } = acquireDetailHistory(nodeId, tab, hours)
  void promise.catch((e: unknown) => {
    if (!(e instanceof Unwanted)) {
      // Errors are surfaced by NodeDetail if the user actually opens the page.
    }
  })
  return release
}

// One module-scoped mouse-dwell slot: only one card/row can sit under a pointer
// at a time, and scrolling cancels any pending dwell so wheel passes cost zero.
let dwellTimer: ReturnType<typeof setTimeout> | undefined
let dwellCancel: (() => void) | null = null
let dwellKey = ""
let scrollWired = false

function ensureScrollCancel() {
  if (scrollWired || typeof addEventListener !== "function") return
  scrollWired = true
  addEventListener("scroll", () => cancelIntentPrefetch(), { passive: true, capture: true })
}

export function cancelIntentPrefetch(id?: number, tab?: DetailTabKey, hours?: number) {
  if (id !== undefined && tab !== undefined) {
    if (hours !== undefined ? dwellKey !== `${id}:${tab}:${hours}` : !dwellKey.startsWith(`${id}:${tab}:`)) return
  }
  clearTimeout(dwellTimer)
  dwellTimer = undefined
  dwellCancel?.()
  dwellCancel = null
  dwellKey = ""
}

export function onIntentEnter(pointerType: string, id: number, tab: DetailTabKey = "resources", hours = 6) {
  if (pointerType !== "mouse") return
  ensureScrollCancel()
  const key = `${id}:${tab}:${hours}`
  if (dwellKey === key && (dwellTimer !== undefined || dwellCancel !== null)) return
  cancelIntentPrefetch()
  dwellKey = key
  dwellTimer = setTimeout(() => {
    dwellTimer = undefined
    dwellCancel = prefetchDetailHistory(id, tab, hours)
  }, 160)
}

export function onIntentDown(pointerType: string, button: number, id: number, tab: DetailTabKey = "resources", hours = 6) {
  if (pointerType !== "mouse" || button !== 0) return
  clearTimeout(dwellTimer)
  dwellTimer = undefined
  dwellCancel = null
  dwellKey = ""
  // Kept alive past pointerup: NodeDetail attaches to this exact in-flight promise.
  void prefetchDetailHistory(id, tab, hours)
}
