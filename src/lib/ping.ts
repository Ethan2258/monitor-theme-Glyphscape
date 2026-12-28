import { keepWithList, mayKeep, readKept } from "./admin.ts"
import { history, joinFill, leaveFill, onFill, shareFill, Unwanted } from "./api.ts"
import { pickProbes, recent, usual } from "./latency.ts"

/**
 * The latency history behind the strips (CardPing.tsx): asked for, kept and
 * shared by every card, row and page that shows a node's.
 *
 * One history query per node and window, `series=ping`, queued with every other
 * (`history` in api.ts), asked only once a card is on screen and kept a minute.
 * And one a node for the last day, which says what each line does when clear
 * (`usual`): kept an hour here, and a day in the browser.
 *
 * While the speed line's minutes are asked for, a strip comes with them (`withFill`).
 */

type PingPoint = { task_id: number; ts: number; latency: number | null; loss?: number }
export type PingData = { ping?: PingPoint[]; probes?: Record<string, string>; loss?: Record<string, number>; step?: number }
/** By probe; null for one with too few answers to say. */
type Usual = Record<string, number | null>
/**
 * `misses`: how many times over it could not be had. `usual`: undefined until the day
 * is in, null where that could not be had, or the window is a day itself.
 */
export type PingEntry = { data: PingData | null; at: number; failed: boolean; misses?: number; usual?: Usual | null }

/** How many blocks the strip is drawn in, and cut into (`.strip`, index.css). */
export const SLOTS = 30
/** How long an answer is kept before the card asks again, */
const FRESH = 60_000
/** and how often it looks whether that is over. */
export const TICK = FRESH / 4
const DAY = 24 * 60 * 60_000

/** Whether something of time `at` is younger than `ms`. Not one from the future, left by a clock since put right: it would stay young for good. */
const younger = (at: number, ms: number) => {
  const age = Date.now() - at
  return age >= 0 && age < ms
}

const cache = new Map<string, PingEntry>()
const listeners = new Map<string, Set<() => void>>()
const inflight = new Set<string>()
export const keyOf = (id: number | string, hours: number) => `${id}:${hours}`
export const entryOf = (key: string) => cache.get(key)
export function listen(key: string, notify: () => void) {
  let set = listeners.get(key)
  if (!set) listeners.set(key, (set = new Set()))
  set.add(notify)
  return () => void set.delete(notify)
}
function put(key: string, entry: PingEntry) {
  cache.set(key, entry)
  listeners.get(key)?.forEach((fn) => fn())
}

/** How many hold each key now; `hold` gives back what lets go of it. */
function holders<K>() {
  const held = new Map<K, number>()
  return {
    has: (key: K) => held.has(key),
    hold(key: K) {
      held.set(key, (held.get(key) ?? 0) + 1)
      return () => {
        const n = (held.get(key) ?? 1) - 1
        if (n > 0) held.set(key, n)
        else held.delete(key)
      }
    },
  }
}
// The strips that cards near the screen, and sorts by latency, want now. A
// query queued for one no one wants by its turn is dropped (`history`), and
// asked for again if its card comes back.
const wanting = holders<string>()
// And the nodes whose strip is near the screen: only those are coloured, and a
// sort by latency, which reads every node's figure, has no use for the day.
const watching = holders<number>()
export const watch = watching.hold
export function want(key: string) {
  const letGo = wanting.hold(key)
  return () => {
    letGo()
    if (key.endsWith(":1") && !wanting.has(key)) leaveFill(parseInt(key))
  }
}

/**
 * The days, kept from visit to visit: asked anew on each, the strips came up
 * grey and took their colours a moment later, and the head of the page waited
 * for its chart behind them.
 */
const DAYS_KEY = "inkpond:clear"
/** `at`: when it was had, which a day later it is no longer to be gone by. `tried`: when it was last asked for. */
type Day = { at: number; tried: number; usual: Usual | null }
const days = new Map<number, Day>()
const stoodIn = (day: Day) => !day.usual || day.tried !== day.at
/** An hour for one that was had, a minute for one that was not. */
const goodFor = (day: Day) => (stoodIn(day) ? 1 : 60) * FRESH
const keptDays = (open: (id: number) => boolean) => [...days].filter(([id]) => open(id))
keepWithList(DAYS_KEY, keptDays, "lasting")
try {
  for (const [id, day] of JSON.parse(localStorage.getItem(DAYS_KEY) ?? "[]")) if (younger(day.at, DAY)) days.set(id, day)
} catch {
  // Storage closed, or not ours to read: asked for like the first time.
}

// The latency order follows the answers once a second at most: sorting by
// latency asks for every node, and each answer re-sorted the whole list.
const anyListeners = new Set<() => void>()
let version = 0
let rankedAt = 0
let rankTimer: ReturnType<typeof setTimeout> | null = null
/** Counts up as answers come in, a second apart at least. */
export const answersSeen = () => version
export function listenAll(notify: () => void) {
  anyListeners.add(notify)
  return () => void anyListeners.delete(notify)
}
function answered() {
  if (rankTimer) return
  rankTimer = setTimeout(() => {
    rankTimer = null
    rankedAt = performance.now()
    version++
    anyListeners.forEach((fn) => fn())
  }, Math.max(0, rankedAt + 1000 - performance.now()))
}

/** The strips on screen, for a page opened again in the tab: its first look has them, and asks for no more than they lack. */
const KEPT_KEY = "inkpond:ping"
type Kept = Omit<PingData, "ping"> & { at: number; ping: [task: number, ts: number, latency: number | null][] }
keepWithList(KEPT_KEY, (open) => {
  const kept: Record<string, Kept> = {}
  for (const [key, { data, at, failed }] of cache) {
    if (!data?.ping || !open(parseInt(key))) continue
    // One that could not be refreshed is due as that page opens.
    kept[key] = { ...data, at: failed ? at - FRESH : at, ping: data.ping.map((p) => [p.task_id, p.ts, p.latency === null ? null : Math.round(p.latency * 100) / 100]) }
  }
  return kept
})
try {
  for (const [key, { at, ping, ...rest }] of Object.entries((readKept(KEPT_KEY) ?? {}) as Record<string, Kept>)) {
    const [id, hours] = key.split(":").map(Number)
    if (younger(at, hours * 60 * FRESH)) cache.set(key, { data: { ...rest, ping: ping.map(([task_id, ts, latency]) => ({ task_id, ts, latency })) }, at, failed: false, usual: usualOf(id, hours) })
  }
} catch {
  // Not ours to read, as another version may have left it.
}

/** What the lines of node `id` do when clear, for a strip of `hours`. One of a whole day has it in it. */
function usualOf(id: number, hours: number) {
  return hours >= 24 ? null : days.get(id)?.usual
}

/** What came of asking for the last `hours` of node `id`: null for nothing. */
function settle(id: number, hours: number, answer: PingData | null) {
  // Not the line's minutes that came with it, four times as much.
  const data = answer && { ping: answer.ping, probes: answer.probes, loss: answer.loss, step: answer.step }
  const key = keyOf(id, hours)
  // Of the day as it now is, which may have come in while this was asked for.
  const usual = usualOf(id, hours)
  if (data) put(key, { data, at: Date.now(), failed: false, usual })
  else {
    // A failure is kept till the next look, then for two of them, then as long as an
    // answer is, and what came before stays shown.
    const have = cache.get(key)
    const misses = Math.min(3, (have?.misses ?? 0) + 1)
    put(key, { data: have?.data ?? null, at: Date.now() - FRESH + TICK * (2 ** (misses - 1) - 0.5), failed: true, misses, usual })
  }
  answered()
  if (data) thenDay(id, hours, data)
}

/**
 * After the strip rather than with it, a refreshed one included: the strips in
 * view come first, and take their colours a moment later.
 */
function thenDay(id: number, hours: number, data: PingData | null) {
  if (data?.ping?.length && hours < 24) loadDay(id)
}

/** Asks for the last `hours` of node `id`, and for its day, unless what is kept is still good. */
export function load(id: number, hours: number) {
  const key = keyOf(id, hours)
  const have = cache.get(key)
  if (inflight.has(key)) return
  if (have && younger(have.at, FRESH)) return thenDay(id, hours, have.data)
  if (hours === 1 && joinFill(id)) return void joined.add(id)
  inflight.add(key)
  history<PingData>(`/nodes/${id}/metrics?series=ping&hours=${hours}&points=${SLOTS * 2}`, { wanted: () => wanting.has(key) })
    .then((data) => settle(id, hours, data))
    .catch((e: unknown) => {
      if (!(e instanceof Unwanted)) settle(id, hours, null)
    })
    .finally(() => inflight.delete(key))
}

/** The nodes whose strip is to come with the speed line's minutes, or by itself where it did not. */
const joined = new Set<number>()
onFill(() => {
  const ids = [...joined]
  joined.clear()
  for (const id of ids) if (wanting.has(keyOf(id, 1))) load(id, 1)
})

/** Has the strips come with the speed line's minutes (`shareFill`), or not: only where there are any, of the last hour. */
export function withFill(on: boolean) {
  shareFill(on ? {
    due: (id) => {
      const have = cache.get(keyOf(id, 1))
      // One that failed as well, however long until its own next try: the first fill comes as the hub is back.
      return !inflight.has(keyOf(id, 1)) && !(have && !have.failed && younger(have.at, FRESH))
    },
    // One that failed is asked for by itself, once a card comes for it that was not waiting yet.
    take: (id, answer) => {
      if (answer || wanting.has(keyOf(id, 1))) settle(id, 1, answer as PingData | null)
    },
  } : null)
}

/** The last day of node `id`, in the hub's 24-minute buckets, for what its lines do when clear. */
function loadDay(id: number) {
  const key = `${id}`
  const have = days.get(id)
  if (!watching.has(id) || inflight.has(key) || (have && younger(have.tried, goodFor(have)))) return
  inflight.add(key)
  const done = (found: Usual | null) => {
    const now = Date.now()
    // One that could not be had leaves the last standing, at its own age.
    const day = found || !have || !younger(have.at, DAY) ? { at: now, tried: now, usual: found } : { ...have, tried: now }
    days.set(id, day)
    try {
      localStorage.setItem(DAYS_KEY, JSON.stringify(keptDays(mayKeep)))
    } catch {
      // Full, or closed: it holds for this visit.
    }
    // Every window of the node's: the operator's setting may have moved to another since.
    for (const [of, entry] of cache) {
      const [node, hours] = of.split(":").map(Number)
      if (node === id && hours < 24) put(of, { ...entry, usual: day.usual })
    }
  }
  history<PingData>(`/nodes/${id}/metrics?series=ping&hours=24&points=60`, {
    // With yesterday's to go by, this can wait till everything else is in.
    rank: have?.usual ? "low" : "normal",
    wanted: () => watching.has(id),
  })
    .then(({ ping = [], step = 24 * 60 }) => {
      const by: Record<string, (number | null)[]> = {}
      for (const p of ping) (by[p.task_id] ??= []).push(p.latency)
      done(Object.fromEntries(Object.entries(by).map(([task, answers]) => [task, enough(answers, step)])))
    })
    .catch((e: unknown) => {
      if (!(e instanceof Unwanted)) done(null)
    })
    .finally(() => inflight.delete(key))
}

// What failed while the line was gone, at once rather than at each card's next
// look. What no one wants by now drops out of the queue again.
globalThis.addEventListener?.("online", () => {
  for (const day of days.values()) if (stoodIn(day)) day.tried = 0
  for (const [key, entry] of cache) {
    if (entry.failed) cache.set(key, { ...entry, at: 0 })
    const [id, hours] = key.split(":").map(Number)
    load(id, hours)
  }
})

/**
 * `usual`, of ten minutes or more, in buckets of `step` seconds, the first and
 * the last of which may have only begun: the fastest tenth of fewer is one
 * answer, and a lucky one would show the rest as slow. And of three buckets,
 * however long: a probe asking every five minutes has but an answer or two in each.
 */
const enough = (answers: (number | null)[], step: number) =>
  answers.filter((v) => v !== null).length >= Math.max(3, 600 / step + 2) ? usual(answers) : null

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
  /** Its round trip when clear (`usual`); null while there is too little to say, undefined while that is being asked. */
  clear: number | null | undefined
  /** The hours `clear` is of: the last day, or the strip's own window where the day has none. */
  clearOf: number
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
export function probeLines(entry: PingEntry | undefined, wanted: string, hours: number, offset: number): ProbeLine[] {
  const { probes, ping, loss, step = hours * 60 } = entry?.data ?? {}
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
    // By the window's own where the day has none -- it could not be had, or the
    // probe is new -- but not before that is known: the colours would change.
    const day = entry.usual?.[id]
    const own = day == null && entry.usual !== undefined
    return {
      id,
      name,
      latest: last ? last.latency : undefined,
      loss: loss?.[id] ?? 0,
      slots,
      start,
      clear: own ? enough(rows.map((r) => r.latency), step) : day,
      clearOf: own ? hours : 24,
    }
  })
}
