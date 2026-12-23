import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react"

import { RING } from "./chart"

export type Range = [number, number]

// The narrowest stretch the window can be closed to, as a share of the whole:
// narrower, a handle would sit on top of the other and neither could be taken.
const MIN_SHARE = 0.02

type Mode = "from" | "to" | "move"

// What a screen reader announces for a handle: the date and time in words,
// "11月20日 14:32", whatever the window. Its value is an epoch in milliseconds,
// which read aloud is a thirteen-digit number, and the axis's own "14:32"
// leaves out the day on a window of a day.
const SPOKEN = new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" })

/** `r` moved by `dt` in `mode`, held within `[w0, w1]` and no narrower than `min`. */
function shift([a, b]: Range, mode: Mode, dt: number, [w0, w1]: Range, min: number): Range {
  if (mode === "from") return [Math.min(Math.max(a + dt, w0), b - min), b]
  if (mode === "to") return [a, Math.max(Math.min(b + dt, w1), a + min)]
  const by = Math.min(Math.max(dt, w0 - a), w1 - b)
  return [a + by, b + by]
}

/**
 * The latency chart's zoom: two handles and the window between them, under the
 * plot and as wide as it, driving the chart's time axis through `onChange`.
 *
 * In place of recharts' Brush, which follows a controlled selection only
 * partly -- one handle per render, and neither while one has focus -- so a
 * reset by Esc or by the button, or a refresh while zoomed, could only be shown
 * by drawing the chart afresh. This one is drawn from `value` on every render.
 *
 * A drag or an arrow key moves the handles at once, from a draft of its own,
 * and hands the range on as a transition, so the chart redraws as fast as it
 * can without holding the handles back; the release, or the key's release,
 * hands on the final range directly. A range that is the whole window is
 * handed on as null.
 *
 * `lines` are drawn along the track, the whole window in small, so the stretch
 * to pick is one the reader can see: paths in a box of 100 by 100.
 *
 * `inset` is the space left and right of the plot within the chart, which the
 * track keeps clear of so its ends sit under the plot's.
 */
export function RangeControl({ window, value, onChange, label, lines, inset }: {
  window: Range
  value: Range | null
  onChange: (range: Range | null, final: boolean) => void
  label: (ts: number) => string
  lines: readonly { key: string; d: string; stroke: string }[]
  inset: { left: number; right: number }
}) {
  const track = useRef<HTMLDivElement>(null)
  const [draft, setDraft] = useState<Range | null>(null)
  const latest = useRef<Range | null>(null)
  const drag = useRef<{ mode: Mode; x: number; from: Range; id: number; width: number } | null>(null)
  const raf = useRef(0)
  const pending = useRef<(() => void) | null>(null)
  useEffect(() => () => cancelAnimationFrame(raf.current), [])

  const [w0, w1] = window
  const span = Math.max(1, w1 - w0)
  const min = span * MIN_SHARE
  const range: Range = draft ?? value ?? window
  const at = (ts: number) => `${(Math.min(1, Math.max(0, (ts - w0) / span)) * 100).toFixed(3)}%`
  const whole = (r: Range): Range | null => (r[0] <= w0 && r[1] >= w1 ? null : r)

  const move = (next: Range) => {
    latest.current = next
    setDraft(next)
    const rangeVal = whole(next)
    pending.current = () => onChange(rangeVal, false)
    if (!raf.current) {
      raf.current = requestAnimationFrame(() => {
        raf.current = 0
        const run = pending.current
        pending.current = null
        run?.()
      })
    }
  }
  const commit = () => {
    if (raf.current) {
      cancelAnimationFrame(raf.current)
      raf.current = 0
    }
    pending.current = null
    const last = latest.current
    if (!last) return
    latest.current = null
    setDraft(null)
    onChange(whole(last), true)
  }

  const grab = (mode: Mode) => (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || drag.current) return
    const width = track.current?.clientWidth ?? 0
    if (!width) return
    // No text selection, and no scroll on a touch screen, while dragging.
    e.preventDefault()
    e.stopPropagation()
    // Focused, so Esc and the arrows reach it afterwards; without the ring,
    // which is for a visitor who got there by keyboard.
    if (mode !== "move") e.currentTarget.focus({ preventScroll: true, focusVisible: false })
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { mode, x: e.clientX, from: range, id: e.pointerId, width }
  }
  const follow = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    move(shift(d.from, d.mode, ((e.clientX - d.x) / d.width) * span, window, min))
  }
  const release = () => {
    drag.current = null
    commit()
  }
  const pointer = { onPointerMove: follow, onPointerUp: release, onPointerCancel: release, onLostPointerCapture: release }
  // A key let go, or focus lost, ends what the keys began, and leaves a drag
  // under way to its pointer.
  const settle = () => {
    if (!drag.current) commit()
  }

  const keys = (mode: "from" | "to") => (e: KeyboardEvent<HTMLElement>) => {
    const from = latest.current ?? range
    // A hundredth of the window a press, a tenth with Shift.
    const step = (span / 100) * (e.shiftKey ? 10 : 1)
    const by =
      e.key === "ArrowLeft" || e.key === "ArrowDown" ? -step
      : e.key === "ArrowRight" || e.key === "ArrowUp" ? step
      : e.key === "Home" ? -span
      : e.key === "End" ? span
      : 0
    if (!by) return
    e.preventDefault()
    move(shift(from, mode, by, window, min))
  }

  const handle = (mode: "from" | "to", ts: number, name: string) => (
    <div
      role="slider"
      tabIndex={0}
      aria-label={name}
      aria-orientation="horizontal"
      aria-valuemin={w0}
      aria-valuemax={w1}
      aria-valuenow={Math.round(ts)}
      aria-valuetext={SPOKEN.format(ts)}
      data-tip={`${name} · ${label(ts)}`}
      onPointerDown={grab(mode)}
      {...pointer}
      onKeyDown={keys(mode)}
      onKeyUp={settle}
      onBlur={settle}
      // Centred on its edge of the window, 14 px wide: wide enough to find
      // with a pointer, and its grip lines say it can be taken. It takes a
      // pointer 5 px further each side, 24 px in all, the least a target
      // should be; the two handles side by side were 14 px each. A finger's 44
      // reach outwards only, leaving the stretch between them to be dragged.
      className={`keep-colors absolute inset-y-0 z-10 -ml-[7px] flex w-3.5 cursor-ew-resize touch-none items-center justify-center gap-[3px] rounded-[5px] border border-foreground/50 bg-card shadow-xs transition-colors hover:border-foreground/80 before:absolute before:-inset-x-[5px] before:-inset-y-0.5 before:content-[''] touch:before:-inset-y-3 ${mode === "from" ? "touch:before:-left-[25px]" : "touch:before:-right-[25px]"} ${RING}`}
      style={{ left: at(ts) }}
    >
      <span className="h-2.5 w-px bg-foreground/60" />
      <span className="h-2.5 w-px bg-foreground/60" />
    </div>
  )

  return (
    <div
      ref={track}
      data-range-control
      className="relative h-7 shrink-0 touch-none select-none"
      style={{ marginLeft: inset.left, marginRight: inset.right }}
    >
      {/* The track: clear, edged in the grid's hairline. */}
      <div className="absolute inset-0 rounded-[5px] border border-border" />
      {/* The stretch in view, in the theme's accent; dragged, it pans. */}
      <div
        aria-hidden
        onPointerDown={grab("move")}
        {...pointer}
        className={`absolute inset-y-0 bg-accent/70 ${draft ? "cursor-grabbing" : "cursor-grab"}`}
        style={{ left: at(range[0]), right: `calc(100% - ${at(range[1])})` }}
      />
      <svg
        aria-hidden
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-x-0 inset-y-1 h-5 w-full overflow-visible"
      >
        {lines.map((l) => (
          <path key={l.key} d={l.d} fill="none" stroke={l.stroke} strokeWidth={1} strokeOpacity={0.7} vectorEffect="non-scaling-stroke" />
        ))}
      </svg>
      {handle("from", range[0], "缩放起点")}
      {handle("to", range[1], "缩放终点")}
    </div>
  )
}
