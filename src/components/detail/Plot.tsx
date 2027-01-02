import {
  memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent,
  type ReactNode,
} from "react"

import { inView, nearest } from "@/lib/cursor"
import { toPixel } from "@/lib/utils"

/**
 * The page's charts, drawn as one SVG each: the resource panels and the
 * latency chart. In place of recharts, which was 330 kB of the node page for
 * what is here a time axis, a value axis, lines, filled areas and bands, a
 * cursor and a readout -- and which laid its charts out over the frames after
 * React's commit, five panels at once in frames of most of a second.
 *
 * The paths are built once per data and size; hovering redraws only the
 * cursor layer on top.
 */

export type Row = { ts: number } & Record<string, unknown>
export type Scale = "linear" | "sqrt"

export type Series =
  /**
   * A line through `key`'s numbers. A missing value breaks it, unless `connect`.
   * `place` is where on the value axis a number goes, for an axis that is not in
   * the numbers' own unit.
   */
  | { kind: "line"; key: string; place?: (v: number) => number; stroke: string; dash?: string; width?: number; opacity?: number; connect?: boolean; solo?: boolean; active?: boolean }
  /** A line filled down to the axis floor. */
  | { kind: "area"; key: string; stroke: string; fillOpacity: number; width?: number; solo?: boolean; active?: boolean }
  /** The range `key`'s `[low, high]` pairs span, filled, the edge of the highs drawn faintly. */
  | { kind: "band"; key: string; place?: (v: number) => number; fill: string; fillOpacity: number; stroke?: string; strokeOpacity?: number; connect?: boolean }

export type TimeAxis = { domain: [number, number]; ticks: number[]; format: (ts: number) => string }
/** `middle` is the tick both halves of a folded axis start from, ruled solid. */
export type ValueAxis = { domain: [number, number]; ticks: number[]; format: (v: number) => string; scale?: Scale; width: number; middle?: number }

/** Room right of the plot for the last time label, centred on its tick, and above it for the top one. */
export const MARGIN = { top: 4, right: 16, bottom: 0, left: 0 }
/** The time labels' row under the plot. */
const X_AXIS = 30
const FONT = 11
/** About the width of a character of an axis label, in the page's monospace at 11 px. */
const CHAR = 6.6

// One cursor for every chart sharing a `sync` name: the resource panels sit in
// a grid of the same width, so the minute under the pointer in one is shown in
// all of them.
//
// A cursor is a time rather than a row's place, since each refresh moves the
// rows on by one, and whether the arrow keys put it there.
type At = { ts: number; keyed: boolean } | null
const sameAt = (a: At, b: At) => a?.ts === b?.ts && a?.keyed === b?.keyed
type Shared = { at: At; listeners: Set<() => void> }
const shared = new Map<string, Shared>()
function sharedOf(name: string): Shared {
  let s = shared.get(name)
  if (!s) shared.set(name, (s = { at: null, listeners: new Set() }))
  return s
}
function setShared(name: string, at: At) {
  const s = sharedOf(name)
  if (sameAt(s.at, at)) return
  s.at = at
  s.listeners.forEach((fn) => fn())
}
const noSync = () => () => {}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => setSize((was) => (was.w === el.clientWidth && was.h === el.clientHeight ? was : { w: el.clientWidth, h: el.clientHeight }))
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, size] as const
}

function yScale(axis: ValueAxis, top: number, bottom: number) {
  const f = axis.scale === "sqrt" ? Math.sqrt : (v: number) => v
  const [d0, d1] = axis.domain
  const a = f(axis.scale === "sqrt" ? Math.max(d0, 0) : d0)
  const b = f(d1)
  const span = b - a || 1
  return (v: number) => {
    const c = axis.scale === "sqrt" ? Math.max(v, 0) : v
    return bottom - ((f(c) - a) / span) * (bottom - top)
  }
}

const fmt = (n: number) => (Math.round(n * 10) / 10).toString()

type Geometry = { w: number; h: number; left: number; right: number; top: number; bottom: number; x: (ts: number) => number; y: (v: number) => number }

/** Where a series draws a number of its own. */
const yOf = (s: Series, g: Geometry) => {
  const place = s.kind === "area" ? undefined : s.place
  return place ? (v: number) => g.y(place(v)) : g.y
}

function paths(rows: Row[], series: Series[], g: Geometry) {
  return series.map((s) => {
    const segs: string[] = []
    const lower: string[] = []
    const dots: [number, number][] = []
    let run: [number, number][] = []
    let runLow: [number, number][] = []
    const y = yOf(s, g)
    const flush = () => {
      if (run.length) {
        if (s.kind === "line") segs.push("M" + run.map(([x, y]) => `${fmt(x)},${fmt(y)}`).join("L"))
        else if (s.kind === "area") {
          const line = run.map(([x, y]) => `${fmt(x)},${fmt(y)}`).join("L")
          segs.push(`M${line}`)
          lower.push(`M${line}L${fmt(run[run.length - 1][0])},${fmt(g.bottom)}L${fmt(run[0][0])},${fmt(g.bottom)}Z`)
        } else {
          const up = run.map(([x, y]) => `${fmt(x)},${fmt(y)}`).join("L")
          const down = runLow.slice().reverse().map(([x, y]) => `${fmt(x)},${fmt(y)}`).join("L")
          segs.push(`M${up}`)
          lower.push(`M${up}L${down}Z`)
        }
      }
      run = []
      runLow = []
    }
    for (const r of rows) {
      const v = r[s.key]
      const x = g.x(r.ts)
      if (s.kind === "band") {
        if (Array.isArray(v) && typeof v[0] === "number" && typeof v[1] === "number") {
          run.push([x, y(v[1])])
          runLow.push([x, y(v[0])])
        } else if (!s.connect) flush()
        continue
      }
      if (typeof v === "number") {
        run.push([x, y(v)])
        if (s.solo && (r.solo as Record<string, true> | undefined)?.[s.key]) dots.push([x, y(v)])
      } else if (!(s.kind === "line" && s.connect)) flush()
    }
    flush()
    return { line: segs.join(""), fill: lower.join(""), dots }
  })
}

/** Which ticks fit: those whose label clears the one before it by a few pixels, and the plot's ends. */
function fitTicks(axis: TimeAxis, g: Geometry): number[] {
  const kept: number[] = []
  let end = -Infinity
  for (const t of axis.ticks) {
    const x = g.x(t)
    const half = (axis.format(t).length * CHAR) / 2
    if (x - half < end + 12) continue
    if (x - half < g.left - 2 || x + half > g.w) continue
    kept.push(t)
    end = x + half
  }
  return kept
}

export type PlotProps = {
  rows: Row[]
  time: TimeAxis
  value: ValueAxis
  series: Series[]
  /** Charts with the same name share one cursor. */
  sync?: string
  /** Reached by Tab, its cursor moved with the arrow keys. */
  focusable?: boolean
  /**
   * The hovered row, for a readout drawn elsewhere (the panel's title row), and
   * whether the arrow keys chose it: only then is it said to a screen reader,
   * which a pointer crossing the plot would have talking all the while.
   */
  onActive?: (row: Row | null, keyed: boolean) => void
  /** A box pinned to the plot's top beside the cursor, for the hovered row. */
  tip?: (row: Row) => ReactNode
  label?: string
}

/**
 * A chart over `rows`, filling its container. The cursor follows a mouse,
 * a finger (until a tap elsewhere), or the arrow keys where `focusable`.
 */
export const Plot = memo(function Plot({ rows, time, value, series, sync, focusable = false, onActive, tip, label }: PlotProps) {
  const [box, { w, h }] = useWidth()
  const clip = "plot" + useId().replace(/[^\w-]/g, "")
  const g = useMemo((): Geometry | null => {
    if (!w || !h) return null
    const left = MARGIN.left + value.width
    const right = w - MARGIN.right
    const top = MARGIN.top
    const bottom = h - X_AXIS
    const [t0, t1] = time.domain
    const span = t1 - t0 || 1
    return { w, h, left, right, top, bottom, x: (ts) => left + ((ts - t0) / span) * (right - left), y: yScale(value, top, bottom) }
  }, [w, h, value, time.domain])

  // Where the lines are cut off, at whole pixels of the screen: an edge within one
  // is a soft one, which took the graphics card a program of its own for lines, and
  // the first node page stood still for 50 ms while that was made.
  const cut = g && [g.left, g.top - 4, g.right, g.bottom + 4].map((v) => toPixel(v, devicePixelRatio))
  const drawn = useMemo(() => (g ? paths(rows, series, g) : []), [rows, series, g])
  const ticks = useMemo(() => (g ? fitTicks(time, g) : []), [time, g])

  // The hovered minute: this chart's own, or the one its sync group points at.
  const [own, setOwn] = useState<At>(null)
  const group = useSyncExternalStore(
    sync
      ? (fn) => {
          const s = sharedOf(sync)
          s.listeners.add(fn)
          return () => s.listeners.delete(fn)
        }
      : noSync,
    () => (sync ? sharedOf(sync).at : null),
  )
  const cursor = sync ? group : own
  const view = useMemo(() => inView(rows, time.domain), [rows, time.domain])
  // Zoomed or moved on from where it stands, the cursor is out of sight with it.
  const active = cursor === null || cursor.ts < time.domain[0] || cursor.ts > time.domain[1] ? -1 : nearest(rows, cursor.ts, view)
  const row = active >= 0 ? rows[active] : null
  const keyed = row !== null && cursor !== null && cursor.keyed

  const point = useCallback(
    (i: number | null, keyed = false) => {
      const to = i === null ? undefined : rows[i]
      const at = to ? { ts: to.ts, keyed } : null
      if (sync) setShared(sync, at)
      else setOwn((was) => (sameAt(was, at) ? was : at))
    },
    [sync, rows],
  )
  useEffect(() => () => {
    if (sync) setShared(sync, null)
  }, [sync])

  useEffect(() => onActive?.(row, keyed), [row, keyed, onActive])

  // Cache the SVG's viewport x-offset on pointer enter/down so pointermove
  // computes the hovered row with zero synchronous layout reads.
  const svgLeft = useRef<number | null>(null)
  useEffect(() => {
    svgLeft.current = null
  }, [w])
  useEffect(() => {
    const clear = () => {
      svgLeft.current = null
    }
    addEventListener("scroll", clear, { passive: true })
    return () => removeEventListener("scroll", clear)
  }, [])

  const at = useCallback(
    (clientX: number) => {
      if (!g || !box.current) return null
      const left = svgLeft.current ?? (svgLeft.current = box.current.getBoundingClientRect().left)
      const x = clientX - left
      if (x < g.left - 8 || x > g.right + 8) return null
      const [t0, t1] = time.domain
      const ts = t0 + ((x - g.left) / (g.right - g.left)) * (t1 - t0)
      return nearest(rows, ts, view)
    },
    [box, g, rows, time.domain, view],
  )
  // Where a mouse rests on the plot: when the data or the stretch of time under
  // it changes, the cursor is the minute it now points at. The arrow keys take
  // the cursor from it until it moves again.
  const resting = useRef<number | null>(null)
  useLayoutEffect(() => {
    if (resting.current !== null) point(at(resting.current))
  }, [at, point])
  // A finger's cursor stays until a tap anywhere else.
  const touched = useRef(false)
  useEffect(() => {
    if (!touched.current) return
    const away = (e: Event) => {
      if (box.current?.contains(e.target as Node)) return
      touched.current = false
      // On another chart of the group it has moved the cursor, not left it.
      if (sync && (e.target as Element).closest?.(`[data-sync="${sync}"]`)) return
      point(null)
    }
    addEventListener("pointerdown", away)
    return () => removeEventListener("pointerdown", away)
  })

  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    const [first, last] = view
    if (last < first) return
    const now = active < 0 ? last : active
    const go = (i: number) => {
      e.preventDefault()
      const to = Math.max(first, Math.min(last, i))
      resting.current = null
      point(to, true)
    }
    if (e.key === "ArrowLeft") go(active < 0 ? now : now - 1)
    else if (e.key === "ArrowRight") go(active < 0 ? now : now + 1)
    else if (e.key === "Home") go(first)
    else if (e.key === "End") go(last)
    // Only its own: with the cursor under a resting mouse, Escape is for
    // whatever else it closes, the zoom above all.
    else if (e.key === "Escape" && keyed) {
      e.preventDefault()
      point(null)
    }
  }

  return (
    <div ref={box} data-sync={sync} className="relative h-full w-full">
      {g && (
        <svg
          width={w}
          height={h}
          className="plot block touch-pan-y select-none"
          role={focusable ? "application" : "img"}
          aria-label={label}
          tabIndex={focusable ? 0 : undefined}
          onKeyDown={focusable ? onKey : undefined}
          // Only the cursor the keys placed goes with the focus: a tap on another
          // chart of the group takes the focus as it moves the cursor there.
          onBlur={focusable ? () => { if (keyed) point(null) } : undefined}
          onPointerEnter={(e) => {
            svgLeft.current = e.currentTarget.getBoundingClientRect().left
          }}
          onPointerMove={(e) => {
            if (e.pointerType === "mouse") resting.current = e.clientX
            else if (!touched.current) return
            point(at(e.clientX))
          }}
          onPointerDown={(e) => {
            svgLeft.current = e.currentTarget.getBoundingClientRect().left
            if (e.pointerType === "mouse") return
            touched.current = true
            point(at(e.clientX))
          }}
          onPointerLeave={(e) => {
            if (e.pointerType === "mouse") {
              svgLeft.current = null
              resting.current = null
              point(null)
            }
          }}
        >
          <Frame g={g} value={value} time={time} ticks={ticks} />
          <defs>
            <clipPath id={clip}>
              {cut && <rect x={cut[0]} y={cut[1]} width={cut[2] - cut[0]} height={cut[3] - cut[1]} />}
            </clipPath>
          </defs>
          <g clipPath={`url(#${clip})`}>
            {series.map((s, i) => {
              const p = drawn[i]
              if (!p) return null
              if (s.kind === "band")
                return (
                  <g key={s.key}>
                    <path d={p.fill} fill={s.fill} fillOpacity={s.fillOpacity} stroke="none" />
                    {s.stroke && <path d={p.line} fill="none" stroke={s.stroke} strokeOpacity={s.strokeOpacity ?? 1} strokeWidth={1} />}
                  </g>
                )
              return (
                <g key={s.key}>
                  {s.kind === "area" && <path d={p.fill} fill={s.stroke} fillOpacity={s.fillOpacity} stroke="none" />}
                  <path
                    d={p.line}
                    fill="none"
                    stroke={s.stroke}
                    strokeWidth={s.width ?? 1.5}
                    strokeOpacity={s.kind === "line" ? s.opacity ?? 1 : 1}
                    strokeDasharray={s.kind === "line" ? s.dash : undefined}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                  {p.dots.map(([x, y]) => (
                    <circle key={x} cx={x} cy={y} r={2} fill={s.stroke} />
                  ))}
                </g>
              )
            })}
          </g>
          {row && <Cursor g={g} row={row} series={series} />}
        </svg>
      )}
      {g && row && tip && <Tip g={g} x={g.x(row.ts)}>{tip(row)}</Tip>}
    </div>
  )
})

/** The grid and both axes' labels. */
const Frame = memo(function Frame({ g, value, time, ticks }: { g: Geometry; value: ValueAxis; time: TimeAxis; ticks: number[] }) {
  return (
    <g className="tnum" fontSize={FONT} fill="currentColor">
      {value.ticks.map((v) => {
        const y = g.y(v)
        return (
          <g key={v}>
            <line x1={g.left} x2={g.right} y1={y} y2={y} className={v === value.middle ? "stroke-foreground/25" : "stroke-border"} strokeDasharray={v === value.middle ? undefined : "3 3"} />
            <text x={g.left - 8} y={y} textAnchor="end" dominantBaseline="central">
              {value.format(v)}
            </text>
          </g>
        )
      })}
      {ticks.map((t) => (
        <text key={t} x={g.x(t)} y={g.bottom + 16} textAnchor="middle" dominantBaseline="central">
          {time.format(t)}
        </text>
      ))}
    </g>
  )
})

/** The hovered minute: a dashed line down the plot and a dot on each line at it. */
function Cursor({ g, row, series }: { g: Geometry; row: Row; series: Series[] }) {
  const x = g.x(row.ts)
  return (
    <g pointerEvents="none">
      <line x1={x} x2={x} y1={g.top} y2={g.bottom} stroke="var(--ring)" strokeDasharray="3 3" />
      {series.map((s) => {
        if (s.kind === "band" || s.active === false) return null
        const v = row[s.key]
        if (typeof v !== "number") return null
        return <circle key={s.key} cx={x} cy={yOf(s, g)(v)} r={3} fill={s.stroke} stroke="var(--card)" strokeWidth={2} />
      })}
    </g>
  )
}

/**
 * The hovered minute's box, pinned to the plot's top beside the cursor, on
 * whichever side it fits, and never wider than the plot: a box overhanging the
 * panel widened a phone's page after a tap.
 */
function Tip({ g, x, children }: { g: Geometry; x: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const room = g.right - g.left
  useLayoutEffect(() => {
    if (ref.current) setWidth(ref.current.offsetWidth)
  }, [children, room])
  let left = x + 10
  if (left + width > g.right) left = x - 10 - width
  left = Math.max(g.left, Math.min(left, g.right - width))
  return (
    <div
      ref={ref}
      className="tnum pointer-events-none absolute z-10 w-max rounded-lg border bg-popover px-2.5 py-1.5 text-xs text-foreground shadow-[0_6px_20px_rgb(0_0_0/0.14)]"
      style={{ top: g.top, left, maxWidth: room, visibility: width ? "visible" : "hidden" }}
    >
      {children}
    </div>
  )
}
