import { createContext, memo, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent } from "react"

import { useArrival } from "@/lib/arrive"
import { cancelIntentPrefetch, onIntentDown, onIntentEnter } from "@/lib/detail-cache"
import { useHubOffset } from "@/lib/clock"
import { pct } from "@/lib/format"
import { blockTier, shortNames, type Tone } from "@/lib/latency"
import { answersSeen, entryOf, keyOf, listen, listenAll, load, probeLines, SLOTS, TICK, want, watch, type PingEntry, type ProbeLine } from "@/lib/ping"
import { cn } from "@/lib/utils"

/**
 * Each node's latency to a few probes -- 电信, 联通, 移动 by default -- on its
 * card and on its page: the latest round trip, a strip of the last hour (or
 * whatever the operator picked) coloured by how each stretch compares with the
 * line when it is clear (lib/latency.ts), and the window's loss. Asked for in
 * issue #2: "which hours were slowest". What it draws is kept in lib/ping.ts.
 */

/** `rows`: how many lines a node is expected to have, until its own are in. */
export type PingSettings = { show: boolean; probes: string; hours: number; rows: number }
export const PingConfig = createContext<PingSettings>({ show: false, probes: "", hours: 1, rows: 3 })

const EMPTY_RANKS: ReadonlyMap<number, number | null> = new Map()

/**
 * The latency history of node `id`, asked for while `active` and refreshed each
 * minute. Pauses while the tab is hidden and catches up immediately on return.
 */
export function useNodePing(id: number, hours: number, active: boolean): PingEntry | undefined {
  const key = keyOf(id, hours)
  const entry = useSyncExternalStore((notify) => listen(key, notify), () => entryOf(key))
  useEffect(() => {
    if (!active) return
    const letGo = [want(key), watch(id)]
    const refresh = () => {
      if (!document.hidden) load(id, hours)
    }
    refresh()
    const timer = setInterval(refresh, TICK)
    document.addEventListener("visibilitychange", refresh)
    return () => {
      letGo.forEach((fn) => fn())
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
    (notify) => (enabled ? listenAll(notify) : () => {}),
    () => (enabled ? answersSeen() : 0),
  )
  const idsKey = enabled ? ids.join(",") : ""
  useEffect(() => {
    if (!enabled || !idsKey) return
    const unwant = idsKey.split(",").map((raw) => want(keyOf(raw, hours)))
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
      const entry = entryOf(keyOf(id, hours))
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

// A block's colour (lib/latency.ts), faint and deep. The deep one leans towards
// the next colour up: a deeper green read as healthier than the usual one, and it
// stands for a slower stretch.
const faded = (colour: string, share: number) => `color-mix(in srgb, ${colour} ${share}%, transparent)`
const between = (colour: string, share: number, next: string) => `color-mix(in srgb, var(--${colour}) ${share}%, var(--${next}))`
const HOT = faded("var(--hot)", 80)
const TONES: Record<Tone, [faint: string, deep?: string]> = {
  ok: [faded("var(--online)", 70), faded(between("online", 45, "warn"), 80)],
  warn: [faded("var(--warn)", 80), faded(between("warn", 55, "hot"), 85)],
  hot: [HOT],
  timeout: ["var(--hot)"],
  plain: [faded("var(--foreground)", 25)],
  none: [faded("var(--foreground)", 10)],
}

/**
 * The strip's blocks as one background, each stretch of a colour a stop of it;
 * the hairlines between them are cut out (`.strip`, index.css). An element to a
 * block made them nearly half of all there is on the page, each laid out before
 * the first paint and styled anew with every change of palette.
 */
function blocks({ slots, clear }: ProbeLine) {
  const colours = slots.map((v) => {
    const { tone, depth } = blockTier(v, clear)
    return (depth && TONES[tone][1]) || TONES[tone][0]
  })
  const stops = colours.flatMap((colour, i) => (colour === colours[i + 1] ? [] : `${colour} 0 ${((i + 1) * 100) / SLOTS}%`))
  return `linear-gradient(to right, ${stops.join()})`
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

/** A line in words: its latest reading, what it is when clear, which the reading's colour is against, and its loss. */
const inWords = (l: ProbeLine, joint: string) =>
  [`${l.name} ${ms(l.latest)}`, l.clear != null && `顺畅时 ${ms(l.clear)}`, l.loss >= 1 && `丢包 ${l.loss.toFixed(1)} %`].filter(Boolean).join(joint)
/** The strip in words, for a screen reader: what the colours show at a glance. */
const spoken = (lines: ProbeLine[]) => lines.map((l) => inWords(l, "，")).join("；")
/** And for a hint, a line to each. */
const hinted = (lines: ProbeLine[]) => lines.map((l) => inWords(l, " · ")).join("\n")
const ms = (v: number | null | undefined) => (v === undefined ? "—" : v === null ? "超时" : v < 1 ? "<1 ms" : `${Math.round(v)} ms`)

function hhmm(sec: number): string {
  const d = new Date(sec * 1000)
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`
}

// The columns of the card's other rows (Ledger.tsx), so the strips run on from
// the bars: the name, the strip with all the room there is, then the figure,
// where those have two. Only a name longer than theirs takes more, of the strip.
// A browser without subgrid (Chrome before 117) gets the same three, set.
const PING_GRID = "grid grid-cols-[minmax(3rem,auto)_minmax(0,1fr)_minmax(5.75rem,auto)] gap-x-2 gap-y-1.5"
const PING_ROW =
  "col-span-3 grid grid-cols-[3rem_minmax(0,1fr)_5.75rem] items-center gap-x-2 supports-[grid-template-columns:subgrid]:grid-cols-subgrid"

/** Their place until the first of them are in, `rows` of them. */
export function PingFrame({ rows }: { rows: number }) {
  return (
    <div className={PING_GRID} aria-hidden>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={`${PING_ROW} h-4`}>
          <span className="blank h-2.5 w-12" />
          <span className="blank h-2.5" />
          <span className="blank ml-auto h-2.5 w-11" />
        </div>
      ))}
    </div>
  )
}

/** A probe's row: name, strip, latest, loss. */
function ProbeRow({ line, hours }: { line: ProbeLine; hours: number }) {
  // Of the block under the pointer, set where the page's hint reads it (Tip.tsx).
  const aim = ({ currentTarget: strip, clientX }: PointerEvent<HTMLElement>) => {
    const { left, width } = strip.getBoundingClientRect()
    const i = Math.min(SLOTS - 1, Math.max(0, Math.floor(((clientX - left) / width) * SLOTS)))
    const v = line.slots[i]
    strip.dataset.tipAt = `${(i + 0.5) / SLOTS}`
    strip.dataset.tip = `${hhmm(line.start + (i * hours * 3600) / SLOTS)} · ${v === undefined ? "无数据" : ms(v)}`
  }
  const summary = `最近 ${hours} 小时${line.loss > 0 ? ` · 丢包 ${line.loss.toFixed(1)} %` : ""}${line.clear != null ? `\n顺畅时 ${ms(line.clear)}（近 ${line.clearOf} 小时最快的一成）` : line.clear === null && line.slots.some((v) => typeof v === "number") ? "\n灰：数据还少，暂不比较快慢" : ""}\n绿：和顺畅时差不多 · 黄：明显变慢 · 红：慢很多或超时`
  return (
    <div className={PING_ROW}>
      {/* Cut off only where it could be too long: see Ledger.tsx. */}
      <span className={cn("max-w-22 text-muted-foreground transition-colors group-hover/ping:text-foreground", line.name.length > 5 ? "truncate" : "whitespace-nowrap")} data-tip={`${line.name} · ${summary}`}>{line.name}</span>
      <span
        className="strip keep-colors h-2.5 min-w-0"
        style={{ backgroundImage: blocks(line) }}
        role="img"
        aria-label={`${line.name} 最近 ${hours} 小时延迟，和这条线顺畅时比：绿差不多，黄明显变慢，红慢很多或超时`}
        onPointerOver={aim}
        onPointerMove={aim}
      />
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
  const { show, probes, hours, rows } = useContext(PingConfig)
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
  // From the strength of the grey rows that stood there, which they take the place of.
  useArrival(box, lines.length > 0, 0.3)
  if (!show) return null
  // Answered with no probes at all: nothing to show, and no space kept, a later
  // refresh that failed included.
  // Out of the rows' flow, not out of the page: hidden, it was never seen to be
  // near, and a probe set up later was not asked after until the page was loaded again.
  if (entry && (!entry.failed || entry.data) && lines.length === 0) return <div ref={box} className="absolute" />
  const clickable = !!onOpen && lines.length > 0
  return (
    <div ref={box} className="mt-2">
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
          "rounded-md",
          clickable && "group/ping -mx-1.5 -my-1 cursor-pointer px-1.5 py-1 transition-colors outline-none hover:bg-secondary/50 focus-visible:ring-2 focus-visible:ring-focus",
        )}
      >
        {lines.length
          ? lines.map((l) => <ProbeRow key={l.id} line={l} hours={hours} />)
          : entry?.failed
          // At the height of the rows it stands for.
          ? <p className="col-span-3 flex items-center text-xs text-muted-foreground" style={{ height: `${rows * 1.375 - 0.375}rem` }}>延迟暂时读取不到，稍后自动重试</p>
          : <div className="col-span-3"><PingFrame rows={rows} /></div>}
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
    ? `${hinted(lines)}${clickable ? "\n点击查看延迟图表" : ""}`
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

// A flex line, whose baseline is its first row's: the label stays beside that.
const SUMMARY = "inline-flex max-w-full flex-wrap gap-x-4"

/** The summary's place until the first of them are in. */
export function PingSummaryFrame() {
  const { rows } = useContext(PingConfig)
  return (
    <span className={SUMMARY} aria-hidden>
      {Array.from({ length: rows }, (_, i) => <span key={i}><span className="wait blank inline-block h-[0.72em] w-25" /></span>)}
    </span>
  )
}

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
        {/* What the colour is against: a red 110 ms beside a plain 300 needs the reason. */}
        <span className="sr-only">{l.clear != null && `，顺畅时 ${ms(l.clear)}`}{i < lines.length - 1 && "；"}</span>
      </span>
    </span>
  ))
  if (!onClick) return <span className={SUMMARY}>{content}</span>
  return (
    <button
      type="button"
      onPointerEnter={onIntent}
      onFocus={onIntent}
      onClick={onClick}
      data-tip={`${hinted(lines)}\n点击查看延迟图表`}
      className={cn(SUMMARY, "touch:relative touch:-my-3 touch:py-3 cursor-pointer rounded-sm text-left outline-none hover:underline hover:decoration-border hover:underline-offset-4 focus-visible:ring-2 focus-visible:ring-focus")}
    >
      {content}
    </button>
  )
}
