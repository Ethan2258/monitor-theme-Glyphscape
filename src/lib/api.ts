import { startTransition, useEffect, useRef, useState } from "react"

import { keepWithList, readKept, readNodesSnapshot, recordKept, recordNodesSnapshot } from "./admin.ts"
import { hubOffset, learnClock } from "./clock.ts"
import { whenStill } from "./still.ts"

export type Metrics = {
  uptime: number
  cpu: number
  load: [number, number, number]
  mem_total: number
  mem_used: number
  swap_total: number
  swap_used: number
  disk_total: number
  disk_used: number
  net_rx: number
  net_tx: number
  total_rx: number
  total_tx: number
  month_rx: number
  month_tx: number
  tcp: number
  udp: number
  procs: number
}

export type Node = {
  id: number
  name: string
  sort: number
  public: boolean
  online: boolean
  /** ISO 3166-1 alpha-2, or empty when the hub could not locate the address. */
  country: string
  /** Set by the operator; empty is ungrouped. Absent from a hub predating groups. */
  group?: string
  /** One line the operator wrote for visitors, plain text; empty for none. Absent on older hubs. */
  public_remark?: string
  last_seen: number
  /** Seconds since `last_seen` on the hub's clock, null for a node never seen. Absent on older hubs. */
  last_seen_ago?: number | null
  metrics: Metrics | null
  os: string
  kernel: string
  arch: string
  virt: string
  cpu_name: string
  cpu_cores: number
  mem_total: number
  swap_total: number
  disk_total: number
  agent_version: string
  price: number
  currency: string
  billing_cycle: string
  expires_at: string | null
  /**
   * Days until `expires_at` on the hub's calendar, negative once past, null
   * without a date. Absent on older hubs.
   */
  expires_in?: number | null
  /** The provider's traffic unit base. Hubs before 1.6.0 always used 1024. */
  traffic_base?: 1000 | 1024
  traffic_limit: number
  traffic_mode: string
  traffic_reset_day: number
  /** Seconds past midnight (0..86399) at which the billing period resets. Panel only; absent on older hubs. */
  traffic_reset_time?: number
  /** IANA timezone for billing resets (empty means the hub's zone). Panel only; absent on older hubs. */
  billing_timezone?: string
  total_rx: number
  total_tx: number
  month_rx: number
  month_tx: number
  /** This period's usage as the plan meters it (`traffic_mode`). Absent on older hubs. */
  month_used?: number
  month_start: string
  day_rx: number
  day_tx: number
  /** Panel only. */
  hostname?: string
  ip?: string
  remark?: string
}

/** Every group in use, in the order of the first node carrying it: the operator's node order decides the tab order. */
export function groupsOf(nodes: Pick<Node, "group">[]): string[] {
  return [...new Set(nodes.map((n) => n.group ?? "").filter(Boolean))]
}

export class ApiError extends Error {
  status: number
  /** Lost on the network at once, rather than refused or timed out: worth asking again. */
  dropped: boolean
  constructor(status: number, message: string, dropped = false) {
    super(message)
    this.status = status
    this.dropped = dropped
  }
}

/**
 * Every error the hub answers is one line of plain text written for the reader.
 * Anything else came from something in front of it -- a proxy's error page, a
 * CDN's challenge, an empty 502 -- and is described by its status instead.
 */
async function failure(res: Response): Promise<ApiError> {
  const text = res.headers.get("content-type")?.startsWith("text/plain") ? (await res.text()).trim() : ""
  return new ApiError(
    res.status,
    text || (res.status >= 500 ? `服务暂时无法访问（HTTP ${res.status}），稍后再试` : `请求被拦截（HTTP ${res.status}），稍后再试`),
  )
}

/**
 * How long one attempt may go unanswered. A connection that died without
 * closing, as when a NAT on a phone's path forgets it, holds a request sent over
 * it until TCP gives up: still pending after 300 s in Chrome over HTTP/1.1,
 * which nginx serves unless configured for HTTP/2. Over HTTP/2 Chrome replaces
 * the dead connection after 10 s itself, but only for a request sent once the
 * connection has been idle 10 s; one sent sooner hangs as over HTTP/1.1.
 * Healthy, the slowest request here, a node's history, answers within 3 s on 4G.
 */
const TIMEOUT = 20_000

/**
 * Further attempts after a timeout. The aborted connection is closed, but the
 * next attempt takes the next idle one, which may be dead as well: Chrome keeps
 * up to six per host, and with four dead the fifth attempt was the first to
 * succeed. Every request here is a GET, so repeating one is safe.
 */
const RETRIES = 6

/**
 * What the page asks for in its head, before any script has run (vite.config.ts),
 * until the first request of the same address takes it up. For that the request
 * has to be of the same kind: this one Chrome and Safari both match, the usual one
 * only Chrome, and Safari asked for everything twice. And only the first, as
 * Safari gives any later one of that kind the same old answer.
 */
const ahead = new Set(Array.from(globalThis.document?.querySelectorAll("link[as=fetch]") ?? [], (link) => link.getAttribute("href")))
const AS_AHEAD: RequestInit = { mode: "no-cors", credentials: "include" }

/** `given`: aborted as the request is given up. A browser without `AbortSignal.any` sees it through. */
export async function api<T>(path: string, given?: AbortSignal): Promise<T> {
  const url = `/api${path}`
  for (let attempt = 0; ; attempt++) {
    try {
      const timeout = AbortSignal.timeout(TIMEOUT)
      const signal = (given && AbortSignal.any?.([given, timeout])) || timeout
      const res = await fetch(url, { signal, ...(ahead.delete(url) && AS_AHEAD) })
      // Sent on to another site, as by a wall to sign in at: the usual kind fails there, and so does this.
      if (res.type === "opaque") throw new TypeError("opaque")
      if (!res.ok) throw await failure(res)
      if (res.status === 204) return undefined as T
      // A 200 carrying HTML is a proxy's page, not the hub's JSON.
      return await res.json().catch((e) => {
        throw e instanceof SyntaxError ? new ApiError(res.status, "收到的不是状态数据，稍后再试") : e
      })
    } catch (e) {
      if (e instanceof ApiError) throw e
      // Anything else failed on the network, the body's read included, where
      // the timeout also applies. Chrome names a timeout before the response
      // TimeoutError and one during the body's read AbortError; so is one given up.
      const timedOut = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")
      if (!timedOut || given?.aborted || attempt === RETRIES) {
        throw new ApiError(0, "网络连接失败，稍后再试", !timedOut)
      }
    }
  }
}

/**
 * Calls `ask` again for what the page did not get and cannot do without: in a second, as one
 * lost on the way is had then, each five after that, and as the hub is back, until the function
 * returned is called. Not in a hidden tab.
 */
export function askAgain(ask: () => void): () => void {
  const again = () => {
    if (!document.hidden) ask()
  }
  const soon = setTimeout(again, 1000)
  const timer = setInterval(again, 5000)
  addEventListener("online", again)
  return () => {
    clearTimeout(soon)
    clearInterval(timer)
    removeEventListener("online", again)
  }
}

/**
 * Throughput, one entry per push, of every node that was reporting in it. Kept
 * by node rather than summed: the summary follows whatever the list is narrowed
 * to -- a group, a country, a search -- and draws the line of exactly those
 * nodes, which a sum taken at arrival could not be split back into. Held beside
 * the stream that feeds it rather than in the tile that draws it: the summary
 * unmounts while a node page is open, so a buffer held there would restart
 * empty on every return.
 *
 * Ten minutes, on a time axis: each entry carries when it was taken. Live pushes
 * come every two seconds; what came before the page opened, or while it was
 * hidden, is filled from the hub's history in its minute buckets (`backfill`),
 * so the line is whole from the first paint and after a return, rather than a
 * sliver growing from the right edge.
 */
export const SPEED_WINDOW = 10 * 60_000
/** How far back entries are kept: a bucket more than is drawn, so that the line starts at the left edge (`lineFrom`). */
export const SPEED_KEPT = SPEED_WINDOW + 90_000
type Speeds = Map<number, { rx: number; tx: number }>
export const speedHistory: { at: number; speeds: Speeds }[] = []

function trimSpeeds(now: number) {
  while (speedHistory.length && speedHistory[0].at < now - SPEED_KEPT) speedHistory.shift()
}

/** The entry of a list kept from an earlier page, until this one has its own, */
let cachedEntry: (typeof speedHistory)[number] | null = null
/** and the nodes on it. */
let cachedIds = new Set<number>()
/**
 * Figures to show at once, of the list an earlier page kept, and the line it kept
 * with it (`packLine`). The list is no push: it says nothing of when, or of a node it lacks.
 */
export function sampleCached(nodes: Node[], line?: unknown) {
  if (speedHistory.length) return
  speedHistory.push(...unpackLine(line))
  sample(nodes)
  cachedEntry = speedHistory[speedHistory.length - 1]
  cachedIds = new Set(nodes.map((n) => n.id))
}

/**
 * The line as one page keeps it for the next: when each entry was, and by node what
 * it had in each, null for none. `filled`: what the hub has been asked for already.
 */
type PackedLine = { at: number[]; of: [id: number, rx: (number | null)[], tx: (number | null)[]][]; filled?: { key: string; to: number } }
const LINE_KEY = "inkpond:line"
/** Past this many nodes it is not kept: a megabyte, written as the page is left. */
const PACK_MAX = 200

/** The line of the nodes `open`, or null for none worth keeping. */
export function packLine(open: (id: number) => boolean): PackedLine | null {
  const own = speedHistory.filter((entry) => entry !== cachedEntry)
  const ids = [...new Set(own.flatMap(({ speeds }) => [...speeds.keys()]))].filter(open)
  if (!ids.length || ids.length > PACK_MAX) return null
  const row = (id: number, key: "rx" | "tx") => own.map(({ speeds }) => {
    const speed = speeds.get(id)
    return speed ? Math.round(speed[key]) : null
  })
  const { key, to, settled } = asked
  const filled = settled && !refusing.size && key.split(",").every((id) => open(+id)) ? { key, to } : undefined
  return { at: own.map((entry) => entry.at), of: ids.map((id) => [id, row(id, "rx"), row(id, "tx")]), filled }
}
keepWithList(LINE_KEY, packLine)

/** What of it is still in the window. None of a line that is not one, nor of a clock since set back. */
function unpackLine(line: unknown): typeof speedHistory {
  const { at, of, filled } = (line ?? {}) as Partial<PackedLine>
  if (!Array.isArray(at) || !Array.isArray(of)) return []
  const rows = of.filter((row) => Array.isArray(row?.[1]) && Array.isArray(row[2]))
  const now = Date.now()
  if (typeof filled?.key === "string") asked = { ...filled, settled: true }
  return at.flatMap((when, i) => {
    if (!(when >= now - SPEED_KEPT && when <= now)) return []
    const speeds: Speeds = new Map()
    for (const [id, rx, tx] of rows) {
      if (typeof rx[i] === "number" && typeof tx[i] === "number") speeds.set(id, { rx: rx[i], tx: tx[i] })
    }
    return [{ at: when, speeds }]
  })
}

/** Adds an entry; true where some of the line went with a clock set back. */
export function sample(nodes: Node[], at = Date.now()): boolean {
  const speeds: Speeds = new Map()
  for (const n of nodes) {
    if (n.online && n.metrics) speeds.set(n.id, { rx: n.metrics.net_rx, tx: n.metrics.net_tx })
  }
  if (cachedEntry) {
    const i = speedHistory.indexOf(cachedEntry)
    if (i >= 0) speedHistory.splice(i, 1)
    // The kept line says nothing of a node its list had not, as an operator's
    // unlisted one, which would come on it as a step up: none of it, then.
    if ([...speeds.keys()].some((id) => !cachedIds.has(id))) speedHistory.length = 0
    cachedEntry = null
  }
  // Entries of a clock's future: at the front of the line, they kept everything
  // after them from being trimmed.
  let lost = false
  while (speedHistory.length && speedHistory[speedHistory.length - 1].at > at) lost = !!speedHistory.pop()
  speedHistory.push({ at, speeds })
  trimSpeeds(at)
  return lost
}

/**
 * Takes a push, and has the hub's minutes fill in what the line then lacks: after
 * a `gap` in the pushes, a clock set back, or a minute and more without one though
 * the stream held, as on a machine asleep. A minute after a fill was lost to a
 * failure that may pass, too, and once the nodes whose history was refused, as of
 * one just deleted, or never answered have left the list: with the stream holding,
 * no gap came to have either asked for again.
 *
 * Asked for are the minutes of those gone within them as well. A page opened as the
 * hub had just begun again, with every machine still to come back, had asked for none.
 */
export function push(nodes: Node[], gap: boolean, at = Date.now()) {
  // None left, by a sleep in the middle of a fill, is as long without.
  const last = speedHistory.at(-1)?.at ?? 0
  const lost = sample(nodes, at) || (at - last > 60_000 && !refusing.size)
  const again = !filling && (refusing.size ? !nodes.some((n) => refusing.has(n.id)) : !asked.settled && at - asked.to >= 60_000)
  if (!(gap || lost || again)) return
  const on = nodes.filter((n) => n.online && n.metrics)
  const were = nodes.filter((n) => !n.online && (n.last_seen_ago ?? Infinity) * 1000 < SPEED_KEPT)
  // With too many to ask for them all, the line goes without the few gone, not without a past.
  const few = on.length + were.length > BACKFILL_MAX && were.length < on.length
  void backfill((few ? on : [...on, ...were]).map((n) => n.id), at - SPEED_KEPT, at)
}

/** The throughput line of the nodes `ids`: their sum in each entry kept, with its time; `silent` where none of them had a reading. */
export function throughput(ids: Iterable<number>): { at: number; rx: number; tx: number; silent: boolean }[] {
  const wanted = [...ids]
  return speedHistory.map(({ at, speeds }) => {
    const total = { at, rx: 0, tx: 0, silent: true }
    for (const id of wanted) {
      const speed = speeds.get(id)
      if (speed) {
        total.rx += speed.rx
        total.tx += speed.tx
        total.silent = false
      }
    }
    return total
  })
}

/**
 * `line` from `start` on, its first point worked out between the entries either
 * side of it, so that it begins at the very edge of the plot. What lies before
 * is left out rather than clipped: a burst just past the edge otherwise set the
 * scale and pressed the line in view flat.
 */
export function lineFrom(line: { at: number; rx: number; tx: number }[], start: number) {
  const first = line.findIndex((s) => s.at >= start)
  if (first < 0) return []
  if (first === 0 || line[first].at === start) return line.slice(first)
  const a = line[first - 1], b = line[first]
  const k = (start - a.at) / (b.at - a.at)
  return [{ at: start, rx: a.rx + (b.rx - a.rx) * k, tx: a.tx + (b.tx - a.tx) * k }, ...line.slice(first)]
}

/**
 * A history query (`/nodes/{id}/metrics`), queued. The hub answers a fifth
 * concurrent one with 503 rather than queueing it, and this page asks for
 * several at once -- the throughput fill, the cards' latency, a node page --
 * so they wait here instead, two at a time, and a 503 is tried again shortly,
 * three times at most. One lost on the network is too, sooner and once more:
 * left to its card's next round, on a line that dropped three in ten, nine cards
 * took up to a minute to fill. A timeout is not, having had its tries (`api`).
 *
 * `DEAD` lost in a row with no answer between is no longer a bad line but none.
 * Then the queue rests, on the same waits, what was lost back in it: it goes on as
 * soon as one is through, and fails as a whole when the waits are up. Each
 * query asking five times over greeted a hub coming back with six times as many,
 * and each giving up at once left 30 cards empty for 15 seconds over half a
 * second offline. It still goes two at a time: with one alone sent ahead, a query
 * left hanging on a dead connection held up all the others.
 *
 * In three ranks, each first come first served: a node page's charts, which
 * someone is waiting on; then the cards' latency; then the throughput fill,
 * which only completes a line already drawn. The fill sent ahead of the cards
 * held the first latency strip back four seconds on 30 nodes.
 *
 * `wanted` is asked again when a query's turn comes: a card scrolled past
 * before then no longer needs its strip, and its query is dropped with
 * `Unwanted` rather than holding up the cards in view. On a fast scroll to the
 * bottom of 100 nodes, the strips in view waited 19 seconds behind the rest.
 */
const HISTORY_AT_ONCE = 2
const AGAIN = [300, 600, 1200, 2400]
const DEAD = 8
/**
 * A chart waits no longer than this for its place: one of a lesser rank under way is then
 * given up, and asked for again behind it, or counts as unanswered after a whole try. Two the
 * hub left hanging held both places for as long as they were tried (`api`), and a chart
 * opened meanwhile came a minute later.
 */
const PATIENCE = 4_000
/** History queries lost on the network since the last one answered, */
let lost = 0
/** how often the queue has rested since then, and the rest it is taking. */
let rests = 0
let resting: ReturnType<typeof setTimeout> | undefined
/** How often it has given up. */
let givenUp = 0
export type HistoryRank = "high" | "normal" | "low"
type HistoryOpts = { rank?: HistoryRank; wanted?: () => boolean }
type HistoryJob = { run: () => void; fail: (e: ApiError) => void; opts: HistoryOpts; stop?: AbortController }
const RANKS: Record<HistoryRank, number> = { high: 2, normal: 1, low: 0 }
const rankOf = (job: HistoryJob) => RANKS[job.opts.rank ?? "normal"]
const historyQueue: HistoryJob[] = []
const underWay = new Set<HistoryJob>()
function historyPump() {
  while (!resting && underWay.size < HISTORY_AT_ONCE && historyQueue.length) historyQueue.shift()!.run()
  // All dropped as unwanted: the next to come has every try of its own.
  if (!underWay.size && !historyQueue.length) rests = 0
}
/** Has `job`, a chart's still in the queue, take the place of one of a lesser rank. */
function overtake(job: HistoryJob) {
  if (!historyQueue.includes(job)) return
  for (const { opts, stop } of underWay) {
    if (opts.rank !== "high" && !stop!.signal.aborted) return stop!.abort()
  }
}
/** Puts `job` in the queue behind those of its rank. */
function enqueue(job: HistoryJob) {
  const behind = historyQueue.findIndex((other) => rankOf(other) < rankOf(job))
  historyQueue.splice(behind < 0 ? historyQueue.length : behind, 0, job)
}
/** Moves the query of `opts` in among those of `rank`, as someone comes to wait on it or no longer does. */
function rerank(opts: HistoryOpts, rank: HistoryRank) {
  if (opts.rank === rank) return
  opts.rank = rank
  const at = historyQueue.findIndex((job) => job.opts === opts)
  if (at >= 0) enqueue(...historyQueue.splice(at, 1) as [HistoryJob])
}
/** `job` was lost with the line gone: the queue rests before it asks again, or gives up. */
function rest(job: HistoryJob, e: ApiError) {
  enqueue(job)
  // The other of two under way: the queue is resting already.
  if (resting) return
  const wait = AGAIN[rests++]
  if (wait) {
    resting = setTimeout(() => hurry(rests), wait)
    return
  }
  rests = 0
  givenUp++
  for (const each of historyQueue.splice(0)) each.fail(e)
}
/**
 * Ends the queue's rest, with all its tries ahead of it again: for a chart just
 * opened, not to be told it failed on the last of others' tries.
 */
export function hurry(rested = 0) {
  rests = rested
  clearTimeout(resting)
  resting = undefined
  historyPump()
}
// The browser says the line is back before the rest is over.
globalThis.addEventListener?.("online", () => {
  forgive()
  hurry()
})
/** A queued history query given up because its `wanted` said no when its turn came. */
export class Unwanted extends Error {}
export function history<T>(path: string, opts: HistoryOpts = {}, attempt = 0): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const unwanted = () => !!opts.wanted && !opts.wanted()
    const run = () => {
      if (unwanted()) return reject(new Unwanted(path))
      underWay.add(job)
      const before = givenUp
      const since = performance.now()
      const { signal } = (job.stop = new AbortController())
      api<T>(path, signal)
        .then((answer) => {
          lost = rests = 0
          resolve(answer)
        }, (e: unknown) => {
          if (signal.aborted && performance.now() - since < TIMEOUT) return enqueue(job)
          if (!(e instanceof ApiError)) return reject(e)
          if (e.dropped) lost++
          // Refused, but the refusal came through.
          else if (e.status) lost = rests = 0
          // Not one still under way as the others gave up: it goes with them.
          if (e.dropped && lost >= DEAD && before === givenUp) return rest(job, e)
          const wait = e.dropped ? (lost < DEAD ? AGAIN[attempt] : 0) : e.status === 503 ? [1500, 3000, 4500][attempt] : 0
          if (wait) setTimeout(() => history<T>(path, opts, attempt + 1).then(resolve, reject), wait)
          else reject(e)
        })
        .finally(() => {
          underWay.delete(job)
          historyPump()
        })
    }
    const job: HistoryJob = { run, opts, fail: (e) => reject(unwanted() ? new Unwanted(path) : e) }
    enqueue(job)
    historyPump()
    if (opts.rank === "high") setTimeout(() => overtake(job), PATIENCE)
  })
}

// Past this many reporting nodes the fill is skipped: one request each, and a
// sum missing some of them would draw a dip that never happened.
const BACKFILL_MAX = 48

/**
 * Fills the line between `from` and `to` (ms) from the hub's minute buckets of
 * every node in `ids`, each placed at its bucket's middle, wherever there is not
 * an entry within half a minute of it on either side: the start of the window and
 * any gap, whatever else the line holds. All or nothing: if
 * any node's history fails, nothing is added, for the same reason. A hub without
 * the history, or one that keeps it from anonymous visitors, simply adds none.
 */
export async function backfill(ids: number[], from: number, to: number) {
  // Those waiting for it (`joinFill`) are told as well where there is nothing to ask for.
  const awaited = expected
  expected = false
  const none = () => {
    if (awaited) tellFill()
  }
  if (!ids.length || ids.length > BACKFILL_MAX || to - from < 60_000) return none()
  // Only where a minute is missing, which a tab hidden for a few seconds
  // leaves none of: each return to the page asked for every node's history,
  // to add nothing. And one fill at a time.
  // A fill asked for while one runs -- the page hidden and shown again
  // before the first had its answers -- runs after it, or the stretch hidden
  // the second time stayed a hole in the line.
  if (filling) {
    again = [ids, from, to]
    return
  }
  // Nor twice for the same stretch of the same nodes. What a hub did not have,
  // or keeps from visitors, stays a hole, and with the stream refused by a proxy
  // every poll came back to it: 390 requests in a minute on 30 nodes. A round
  // lost to a failure that may pass is asked again, a minute later or as the hub is
  // back (`forgive`).
  const key = ids.join()
  // Nothing asked for in a time still to come, as before a clock was set back, counts.
  const since = asked.key === key && asked.to <= to && (asked.settled || to - asked.to < 60_000) ? Math.max(from, asked.to) : from
  if (widestGap(since, to) <= 60_000) return none()
  filling = true
  const filled = fill(ids, from, to)
  tellFill()
  const settled = await filled.catch(() => false)
  filling = false
  asked = { key, to, settled }
  const next = again
  again = null
  const more = next && backfill(...next)
  tellFill()
  await more
}
let filling = false
/** Until the first list has come, whose arrival starts the first fill, and the first after a return to the page. */
let expected = true
export function expectFill() {
  expected = true
}
/** Whether the line's history is on its way. */
export const isFilling = () => filling || expected
const fillWatchers = new Set<() => void>()
/** Calls `fn` as a fill starts and as it ends, with what it brought on the line: drawn then, not on the next push. */
export function onFill(fn: () => void): () => void {
  fillWatchers.add(fn)
  return () => void fillWatchers.delete(fn)
}
/** How often `onFill` has had something to tell: for one who comes to it late to see that it has missed something. */
export const fillTurn = () => turns
let turns = 0
function tellFill() {
  turns++
  fillWatchers.forEach((fn) => fn())
}
/** The first list could not be had, nor then the history that comes after it. */
export function noList() {
  if (!expected) return
  expected = false
  tellFill()
}
let asked = { key: "", to: 0, settled: true }
/** The nodes whose history the hub refused in the last fill, or left unanswered through every try (`api`): two minutes, each time. */
const refusing = new Set<number>()
/** The node the last fill failed on: the next asks for it first, and once, as the others are of no use to the line without it. */
let stuck = 0
let again: [number[], number, number] | null = null
/** The line or the hub is back: a fill lost meanwhile need not wait its minute out, nor is any node to blame for it. */
function forgive() {
  if (asked.settled) return
  asked.to = stuck = 0
  refusing.clear()
}

/** The longest stretch of the line between `from` and `to` (ms) with no entry on it. */
export function widestGap(from: number, to: number): number {
  let last = from
  let widest = 0
  for (const { at } of speedHistory) {
    if (at < from) continue
    if (at >= to) break
    widest = Math.max(widest, at - last)
    last = at
  }
  return Math.max(widest, to - last)
}

/**
 * The latency strips on the cards (lib/ping.ts) are of the last hour, and so is
 * the answer the fill takes its minutes from: asked for whole, it has both. By
 * halves, nine machines took 27 queries, and the line, last in the queue, came a
 * second and a half after the page.
 *
 * `due` says whose strip there is a use for, and `take` is given its answer,
 * null where there was none to be had.
 */
type Sharing = { due: (id: number) => boolean; take: (id: number, answer: unknown) => void }
let sharing: Sharing | null = null
export function shareFill(strips: Sharing | null) {
  sharing = strips
}
/** The nodes whose strip is on its way with the line's minutes: how to ask for it. */
const shared = new Map<number, HistoryOpts>()
/**
 * Whether the strip of node `id` is, or may be once the list has come, as `onFill`
 * tells: asked for meanwhile, that hour was asked for twice. Its query then goes
 * ahead with the cards' own, until `leaveFill`.
 */
export function joinFill(id: number): boolean {
  const opts = shared.get(id)
  if (opts) rerank(opts, "normal")
  return !!opts || (expected && !!sharing)
}
/** No card waits for that strip any more: behind those of the cards now in view. */
export function leaveFill(id: number) {
  const opts = shared.get(id)
  if (opts) rerank(opts, "low")
}

/** False when a failure that may pass, the network's or the hub's own, left the stretch unanswered. */
async function fill(ids: number[], from: number, to: number): Promise<boolean> {
  type Bucket = { ts: number; net_rx: number; net_tx: number }
  const hours = Math.min(24, Math.max(1, Math.ceil((Date.now() - from) / 3_600_000)))
  const minutes = Math.ceil((Date.now() - from) / 60_000) + 2
  const strips = hours === 1 ? sharing : null
  refusing.clear()
  const first = stuck
  stuck = 0
  // One that fails leaves the line no use for the others: of those still to be
  // asked for, only the strips a card waits for are. All are awaited all the same,
  // or the next fill asked for some that were still in the queue.
  let failed = false
  let settled = true
  /** The last minute (s) of each answer, in the order they came. */
  const ends: number[] = []
  const answers = await Promise.all([...ids].sort((a, b) => +(b === first) - +(a === first)).map(async (id) => {
    const opts: HistoryOpts = { rank: "low", wanted: () => !failed || opts.rank !== "low" }
    const both = !!strips?.due(id)
    if (both) shared.set(id, opts)
    let answer: { metrics?: Bucket[]; step?: number } | null = null
    try {
      // Queued with every other history query (`history`).
      answer = (await history<typeof answer>(`/nodes/${id}/metrics?hours=${hours}&points=${Math.min(1440, hours * 60)}${both ? "" : "&series=metrics"}`, opts, id === first ? AGAIN.length : 0)) ?? {}
    } catch (e) {
      failed = true
      if (!(e instanceof Unwanted)) {
        stuck = id
        const { status, dropped } = e as ApiError
        const refused = status >= 400 && status < 500
        // A proxy's page in its place, a 200, is neither.
        if (refused || !(status || dropped)) refusing.add(id)
        if (!refused) settled = false
      }
    }
    if (both) {
      shared.delete(id)
      // Not of one dropped from the queue, which has not failed.
      if (answer || stuck === id) strips!.take(id, answer)
    }
    const metrics = (answer?.metrics ?? []).slice(-minutes)
    ends.push(Math.max(...metrics.map((b) => b.ts)))
    return { id, metrics, step: answer?.step ?? 60 }
  }))
  if (failed) return settled
  const middle = (ts: number, step: number) => ts * 1000 + (step * 1000) / 2 - hubOffset()
  // The hub may be through with another minute by the time the last of them is asked for. Of
  // that one the line has nothing, rather than a sum without those asked before it, a dip that
  // never happened. Not by one silent of its own accord, though, as a machine just gone.
  const { step } = answers[0]
  const end = ends.find((ts) => ts >= Math.max(...ends) - (Date.now() - to) / 1000 - step)!
  // By its middle the hub's last minute is two old at the most. One a little older is of a
  // clock a few seconds slow, too few to be told (clock.ts), but not for a gap just too wide to
  // draw to stand on the line for ten minutes.
  const late = to - middle(end, step) - 119_000
  const slow = late > 0 && late < 6_000 ? late : 0
  const filled = new Map<number, Speeds>()
  for (const { id, metrics, step } of answers) {
    for (const b of metrics) {
      // The hub's stamp, on the browser's clock as the rest of the line is.
      const at = middle(b.ts, step) + slow
      if (at < from || at >= to || b.ts > end) continue
      const near = (from: number, to: number) => speedHistory.some((e) => e.at - at > from && e.at - at < to)
      // Beside a push, two readings of the same moment.
      if (near(-2_000, 2_000) || (near(-30_000, 0) && near(0, 30_000))) continue
      let speeds = filled.get(at)
      if (!speeds) filled.set(at, (speeds = new Map()))
      speeds.set(id, { rx: b.net_rx, tx: b.net_tx })
    }
  }
  if (!filled.size) return true
  for (const [at, speeds] of filled) speedHistory.push({ at, speeds })
  speedHistory.sort((a, b) => a.at - b.at)
  trimSpeeds(Date.now())
  return true
}

/** A malformed report must not remove every other node from the page. */
export function safeNodes(nodes: Node[]): Node[] {
  const number = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0
  const fields = ["uptime", "cpu", "mem_total", "mem_used", "swap_total", "swap_used", "disk_total", "disk_used",
    "net_rx", "net_tx", "total_rx", "total_tx", "month_rx", "month_tx", "tcp", "udp", "procs"] as const
  return nodes.map((node) => {
    const m = node.metrics
    return !m || (fields.every((key) => number(m[key])) && Array.isArray(m.load) && m.load.length === 3 && m.load.every(number))
      ? node : { ...node, metrics: null }
  })
}

/**
 * Whether two reports of a node say the same thing: every field equal, the
 * metrics and their load averages compared field by field. Three levels deep
 * is all a node has: the node, its metrics, their load averages.
 *
 * `last_seen_ago` alone is compared by the minute: the hub counts it up on
 * every push for a node that has gone quiet, and the page shows it in minutes
 * at its finest (`uptime`), so a count that has not crossed a minute changes
 * nothing on screen and the offline card is left as drawn.
 */
function same(a: unknown, b: unknown, depth = 3): boolean {
  if (Object.is(a, b)) return true
  if (!depth || typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) return false
  return keys.every((k) => {
    const x = (a as Record<string, unknown>)[k], y = (b as Record<string, unknown>)[k]
    if (k === "last_seen_ago" && typeof x === "number" && typeof y === "number") return Math.floor(x / 60) === Math.floor(y / 60)
    return same(x, y, depth - 1)
  })
}

/**
 * The nodes of `next`, each replaced by its object in `previous` when nothing
 * in it changed. Every push parses into all-new objects, so without this no
 * card could tell by identity that its node is as it was, and every card on
 * the page would draw again every two seconds -- an offline one included.
 */
export function reuseNodes(previous: Map<number, Node>, next: Node[]): Node[] {
  return next.map((node) => {
    const old = previous.get(node.id)
    return old && same(old, node) ? old : node
  })
}

/**
 * Asks the hub to gzip each pushed frame, sent then as a binary message: a
 * hundred reporting nodes are about 110 KB of JSON every two seconds, 15 KB
 * compressed. Only where the browser can decompress it; a hub that predates the
 * parameter ignores it and sends text, which [frameText] passes through.
 */
const GZIP = typeof DecompressionStream === "function" ? "?gzip" : ""

/** A pushed frame as text: a gzipped one arrives as binary. */
const frameText = (data: string | Blob) =>
  typeof data === "string" ? data : new Response(data.stream().pipeThrough(new DecompressionStream("gzip"))).text()

/**
 * Live node list. Uses the WebSocket the hub pushes every two seconds, falling
 * back to polling if it cannot be established.
 */
export function useNodes() {
  const [nodes, setNodes] = useState<Node[] | null>(() => {
    const cached = readNodesSnapshot<Node>()
    if (!cached) return null
    const safe = safeNodes(cached)
    sampleCached(safe, readKept(LINE_KEY))
    return safe
  })
  const [error, setError] = useState<string | null>(null)
  // How often the hub has answered 401 since the last list: the status page has
  // been closed to anonymous callers since this tab loaded. The hub also ends the
  // stream, so this surfaces on the fallback fetch the reconnect starts; a close
  // allows a client to re-query its state but cannot compel it.
  const [closed, setClosed] = useState(0)
  // False while the list is still the snapshot of an earlier page, which lacks
  // the nodes only an operator sees: one missing from it may yet arrive.
  const [fresh, setFresh] = useState(false)
  /** Whether the page opened with a list to show. */
  const shown = useRef(!!nodes)

  useEffect(() => {
    let socket: WebSocket | null = null
    let poll: ReturnType<typeof setInterval> | null = null
    let retry: ReturnType<typeof setTimeout> | null = null
    let silent: ReturnType<typeof setTimeout> | null = null
    let late: ReturnType<typeof setTimeout> | null = null

    // The throughput line is on a time axis, so a gap -- the page hidden, the
    // stream silent -- is time with no pushes. The first arrival on load, and
    // the first after a return, fill it from the hub's minute history.
    let gap = true
    // When the last list arrived, by either path, or the wait for the first began: by a clock nobody can set.
    let lastReceived = performance.now()
    let previous = new Map<number, Node>()
    let blank = !shown.current
    const receive = (list: Node[]) => {
      learnClock(list)
      const safe = reuseNodes(previous, safeNodes(list))
      previous = new Map(safe.map((n) => [n.id, n]))
      const now = performance.now()
      const back = now - lastReceived >= 10_000
      lastReceived = now
      // Before the push, for the strips to come with the line's minutes.
      if (back) forgive()
      push(safe, gap)
      gap = refused = false
      // The hub back is as good as the line back: what failed meanwhile, strips, charts and
      // files, is asked for again at once, not when its own next try is due.
      if (back) dispatchEvent(new Event("online"))
      // Not mid-way through a palette change, where a full re-render would stall it.
      whenStill("nodes", () => {
        const show = () => {
          setNodes(safe)
          setFresh(true)
        }
        // In a transition, so a push is rendered in slices between the scenes'
        // frames rather than as one long task. But the first onto a blank page
        // at once, the few rows in view (NodeList): where the scene took all the
        // time there was, the page stayed blank a second or two longer.
        if (blank) show()
        else startTransition(show)
        blank = false
        setError(null)
        setClosed(0)
      })
    }

    // The snapshot a reload or the panel mounts from. Serialising it is some
    // 30 KB of JSON into sessionStorage, which on every push cost more than the
    // push itself; only the last one before the page goes is ever read. So the
    // first is kept at once, for a handoff to the panel straight after load, and
    // the rest wait for the page to be hidden, left or unmounted -- the panel's
    // handoff unmounts this page before it asks for the list.
    let saved = false
    let unsaved: { nodes: Node[]; admin?: boolean } | null = null
    const record = (nodes: Node[], admin?: boolean) => {
      // What may be kept of the nodes meanwhile goes by the list there is now, though.
      recordNodesSnapshot(nodes, admin, !saved)
      if (saved) unsaved = { nodes, admin }
      saved = true
    }
    let savedAt = -Infinity
    const save = () => {
      // A page that is left is hidden first: the same twice, and some of it is large.
      if (performance.now() - savedAt < 100) return
      savedAt = performance.now()
      if (unsaved) recordNodesSnapshot(unsaved.nodes, unsaved.admin)
      unsaved = null
      recordKept()
    }

    // Bumped by `pause`: a request started before the page was hidden may fail
    // or land after a fresh one, and neither result describes the page now.
    let epoch = 0
    // One request at a time: against a hub that has stopped answering, one
    // every five seconds, each waiting out its retries, piled up past the
    // browser's six connections to the host. Per epoch, so one left hanging
    // from before the page was hidden does not hold back the fetch on return.
    let fetching = -1
    let refused = false
    const fetchOnce = () => {
      if (fetching === epoch) return
      const started = (fetching = epoch)
      const asked = performance.now()
      return api<{ nodes: Node[]; admin?: boolean }>("/nodes")
        .then((d) => {
          // Nor does a late answer replace a list that arrived after it was asked for.
          if (started !== epoch || lastReceived > asked) return
          record(d.nodes, d.admin)
          receive(d.nodes)
          if (document.hidden) expectFill()
        })
        .catch((e: Error) => {
          if (started !== epoch) return
          noList()
          // A request lost on a dead pooled connection says nothing of an open
          // stream, whose own watchdog reports it going quiet.
          if (e instanceof ApiError && e.status === 0 && socket?.readyState === WebSocket.OPEN) return
          if (e instanceof ApiError && e.status === 401) {
            setClosed((n) => n + 1)
            // The reader is on the way to the panel (App.tsx): an error only if they are still here at the next.
            if (!refused) return void (refused = true)
          }
          setError(e.message)
        })
        .finally(() => {
          if (fetching === started) fetching = -1
        })
    }

    const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/ws${GZIP}`
    // A hub restart closes every stream. Without reconnecting, a page that
    // outlives a deploy would remain on the fallback poll for the rest of its
    // life, refreshing every 5 seconds rather than 2 with no indication.
    const connect = () => {
      let opened: WebSocket
      try {
        opened = new WebSocket(url)
      } catch {
        poll ??= setInterval(fetchOnce, 5000)
        return
      }
      socket = opened
      // Re-armed by every frame read. Five of the hub's two-second pushes without one
      // mean the connection died without closing, as when a NAT on the path
      // forgets it or the hub's machine drops off the network; the browser sends
      // nothing on it and would notice only when TCP keepalive gives up, 450 s
      // later in Chrome. The stream is replaced rather
      // than closed and awaited: on a dead connection the close event arrives
      // only after the 60 s closing handshake times out. The notice stays until
      // data arrives, since with no network the fetch started alongside may hang
      // rather than fail.
      const watch = () => {
        if (silent) clearTimeout(silent)
        silent = setTimeout(() => {
          // The notice only if nothing has come by the poll either: a stream
          // that never sends, behind a proxy that accepts it, is replaced every
          // ten seconds while the poll keeps the figures current.
          if (performance.now() - lastReceived >= 10_000) setError("实时数据中断，正在重新连接")
          replace()
        }, 10_000)
      }
      watch()
      // In arrival order: a gzipped frame decodes asynchronously, and one that
      // finishes after this stream closed or was replaced describes nothing
      // current. Only a frame that reads re-arms the watchdog, so a stream whose
      // frames cannot be read counts as silent and is replaced.
      let decoded = Promise.resolve()
      opened.onmessage = (event) => {
        decoded = decoded
          .then(async () => {
            const frame = JSON.parse(await frameText(event.data)) as { nodes: Node[]; admin?: boolean }
            if (opened.readyState !== WebSocket.OPEN) return
            watch()
            record(frame.nodes, frame.admin)
            receive(frame.nodes)
            // The stream has returned; the poll was only covering for it.
            if (poll) {
              clearInterval(poll)
              poll = null
            }
          })
          .catch((e) => console.warn("live frame dropped:", e))
      }
      opened.onerror = () => opened.close()
      opened.onclose = () => {
        if (silent) clearTimeout(silent)
        // Five seconds at least with nothing arriving: filled once it returns.
        gap = true
        poll ??= setInterval(fetchOnce, 5000)
        retry = setTimeout(connect, 5000)
      }
    }

    // A silent stream swapped for a new one, the poll covering meanwhile. Not
    // `resume`, whose `pause` stopped the poll each time, so that data came
    // only once per replacement.
    const replace = () => {
      if (socket) {
        socket.onclose = null
        socket.close()
        socket = null
      }
      if (retry) clearTimeout(retry)
      retry = null
      gap = true
      poll ??= setInterval(fetchOnce, 5000)
      fetchOnce()
      connect()
    }

    // A phone suspends a page it sends to the background and drops its
    // connections without telling it. Back in front, the socket may still read
    // as open while nothing arrives, or close and wait out the retry, either
    // way leaving the figures from before; a request caught in flight fails.
    // So a hidden page lets go of the stream and starts nothing, and a visible
    // one fetches at once and opens a fresh stream.
    const pause = () => {
      epoch++
      if (socket) {
        socket.onclose = null
        socket.close()
        socket = null
      }
      if (poll) clearInterval(poll)
      if (retry) clearTimeout(retry)
      if (silent) clearTimeout(silent)
      if (late) clearTimeout(late)
      poll = retry = silent = late = null
    }
    const resume = () => {
      pause()
      gap = true
      fetchOnce()
      connect()
      // The strips wait for the list no longer than that: one that hung held them for as long as its tries.
      late = setTimeout(noList, 5000)
    }
    const visibility = () => {
      if (!document.hidden) return resume()
      save()
      pause()
      expectFill()
    }
    document.addEventListener("visibilitychange", visibility)
    // A reload or a link away does not always hide the page first.
    addEventListener("pagehide", save)
    // Opened in a background tab, it fetches once, for the title and the first
    // look, and streams from when it is shown.
    if (document.hidden) void fetchOnce()
    else resume()

    return () => {
      document.removeEventListener("visibilitychange", visibility)
      removeEventListener("pagehide", save)
      save()
      pause()
    }
  }, [])

  return { nodes, fresh, error, closed }
}
