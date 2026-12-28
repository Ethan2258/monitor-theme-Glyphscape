import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"

import { cancelFrame, requestBeat } from "@/lib/beat"
import { countryName } from "@/lib/countries"
import { placeOf } from "@/lib/places"
import { isCardless } from "@/lib/pond"
import {
  type Bead,
  COARSE,
  countSpot,
  cruiseLat,
  cruiseSpeed,
  FINE,
  giveBack,
  grab,
  landDots,
  limb,
  placeCounts,
  poseLon,
  type Region,
  regionsOf,
  shortestArc,
  type Side,
  springStep,
  TILT,
  tilted,
  wrapLon,
} from "@/lib/globe"
import { arrive } from "@/lib/arrive"
import { registerGlobeSync } from "@/lib/palette"
import { cn } from "@/lib/utils"

/** Where to face the largest group of nodes from. */
const front = (regions: readonly Region[]) => ({ lon: poseLon(regions[0]), lat: regions[0].lat })

/** The nodes of one country, at the point that stands for it. */
export type Marker = { code: string; lat: number; lon: number; count: number; online: number }

const RAD = Math.PI / 180
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)

// Lit from the upper left, in front: the same corner a page is read from.
const LIGHT = (() => {
  const v = [-0.45, 0.5, 0.74]
  const n = Math.hypot(...v)
  return v.map((c) => c / n)
})()

/** Room around the sphere for a marker's ring to spread into. */
const PAD = 14
/** How long the globe holds still after a drag, and on first sight, facing the nodes, before it cruises (ms). */
const REST = 1500
/** Critically damped spring frequency (rad/s) for turning to a picked country. */
const AIM_OMEGA = 7.5
/** Exponential damping rate (1/s) for flick inertia coasting. */
const COAST_DRAG = 2.4
/** Degrees between the lines of latitude and longitude. */
const GRID = 30
/** How the land's dots are sorted for drawing: by how far they are turned away, and by how dark. */
const DEPTHS = 6
const TONES = 12
/** How long a count takes to go, or to come, and a bead to grow under the pointer (ms). */
const EASE = 110
/**
 * As opaque as a marker gets. A picture laid down whole and one laid down see-through are drawn by
 * two programs on the graphics card: the second was made as the first marker came near the edge,
 * some seconds in, and the page stood still for 90 ms.
 */
const WHOLE = 0.99

type Colors = { fg: string; globe: string; land: string; marker: string; offline: string; dark: boolean; wraith: boolean }

/** The palette the globe stands in. */
function readColors(el: Element): Colors {
  const style = getComputedStyle(el)
  const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback
  const root = document.documentElement
  return {
    fg: read("--foreground", "#262523"),
    globe: read("--globe", "#ece8e1"),
    land: read("--globe-land", "#3b3936"),
    marker: read("--marker", "#c8623f"),
    offline: read("--offline", "#7d7871"),
    dark: root.classList.contains("dark"),
    wraith: root.classList.contains("wraith"),
  }
}

/** A steady fraction per country code, so each marker's ring keeps its own beat. */
function phase(code: string): number {
  let h = 0
  for (const c of code) h = (h * 31 + c.charCodeAt(0)) % 997
  return h / 997
}

/** What of the globe stays put while it turns, drawn once a size and a palette. */
type Stage = { ball: HTMLCanvasElement; paint: CanvasPattern; glow: HTMLCanvasElement }

/**
 * The ball: a shadow or a glow round it, paper lighter where the light falls
 * and darker away from it, light along its edge, so it stands as a ball rather
 * than lies as a disc. `paint` is the same picture to fill with, for clearing a
 * space round a bead or a count in the light the ball has there.
 */
function setStage(size: number, width: number, colors: Colors): Stage {
  const { dark, wraith } = colors
  const ball = document.createElement("canvas")
  ball.width = ball.height = width
  const ctx = ball.getContext("2d")!
  const k = width / size
  ctx.setTransform(k, 0, 0, k, 0, 0)
  const c = size / 2, r = c - PAD
  const ink = dark ? "0,0,0" : wraith ? "29,35,33" : "58,48,36"
  const light = dark ? (wraith ? "206,222,218" : "255,240,226") : "255,255,255"
  const radial = (x: number, y: number, from: number, to: number, stops: [number, string][]) => {
    const g = ctx.createRadialGradient(x, y, from, x, y, to)
    for (const [at, color] of stops) g.addColorStop(at, color)
    return g
  }
  const disc = (fill: string | CanvasGradient) => {
    ctx.fillStyle = fill
    ctx.beginPath()
    ctx.arc(c, c, r, 0, Math.PI * 2)
    ctx.fill()
  }

  // Round it: by day the shadow it throws, away from the light; by night the
  // light that catches the air, on the side it comes from.
  const off = dark ? -3 : 3
  ctx.fillStyle = radial(c + off, c + off, r * 0.94, r + PAD - 3, [[0, `rgba(${dark ? light : ink},${dark ? 0.13 : 0.1})`], [0.5, `rgba(${dark ? light : ink},${dark ? 0.045 : 0.035})`], [1, `rgba(${dark ? light : ink},0)`]])
  ctx.fillRect(0, 0, size, size)
  disc(colors.globe)
  const lx = c + LIGHT[0] * r * 0.62, ly = c - LIGHT[1] * r * 0.62
  disc(radial(lx, ly, r * 0.45, r * 1.5, [[0, `rgba(${ink},0)`], [0.5, `rgba(${ink},${dark ? 0.16 : 0.04})`], [1, `rgba(${ink},${dark ? 0.55 : 0.24})`]]))
  disc(radial(lx, ly, 0, r * 0.95, [[0, `rgba(${light},${dark ? 0.1 : 0.55})`], [1, `rgba(${light},0)`]]))
  // Along the edge: the light grazing it by night, what the page throws back into the shadow by day.
  const lean = r * 0.1 * (dark ? 1 : -1)
  disc(radial(c + lean, c + lean, r * 0.96, r * 1.15, [[0, `rgba(${light},0)`], [1, `rgba(${light},${dark ? 0.3 : 0.4})`]]))
  const edge = ctx.createLinearGradient(c - r * 0.7, c - r * 0.7, c + r * 0.7, c + r * 0.7)
  edge.addColorStop(0, `rgba(${dark ? light : ink},${dark ? 0.42 : 0.1})`)
  edge.addColorStop(1, `rgba(${dark ? light : ink},${dark ? 0.07 : 0.2})`)
  ctx.strokeStyle = edge
  ctx.beginPath()
  ctx.arc(c, c, r, 0, Math.PI * 2)
  ctx.stroke()

  const paint = ctx.createPattern(ball, "no-repeat")!
  paint.setTransform(new DOMMatrix().scale(1 / k))

  // By night a node is a light, and lights the ground about it.
  const glow = document.createElement("canvas")
  glow.width = glow.height = 64
  const g = glow.getContext("2d")!
  g.fillStyle = colors.marker
  g.fillRect(0, 0, 64, 64)
  g.globalCompositeOperation = "destination-in"
  const fade = g.createRadialGradient(32, 32, 0, 32, 32, 32)
  fade.addColorStop(0, "rgba(0,0,0,0.36)")
  fade.addColorStop(0.45, "rgba(0,0,0,0.1)")
  fade.addColorStop(1, "rgba(0,0,0,0)")
  g.fillStyle = fade
  g.fillRect(0, 0, 64, 64)
  return { ball, paint, glow }
}

/** A direction in the view's frame: x right, y up, z towards the reader. */
type Vec = { x: number; y: number; z: number }

/**
 * Adds to the path what can be seen of a circle of the sphere: the one square
 * to `axis`, `height` along it from the centre, or only the part of it within
 * `span` radians of the direction `about`. Seen from the front it lies on an ellipse.
 */
function ring(ctx: CanvasRenderingContext2D, axis: Vec, height: number, cx: number, cy: number, r: number, about?: Vec, span = Math.PI) {
  const wide = Math.sqrt(1 - height * height)
  const across = Math.hypot(axis.x, axis.y)
  const lean = Math.max(1e-6, across)
  // Two directions along the circle: `u` in the plane of the disc's edge, `v` a quarter turn on, towards the
  // reader. Seen square on, any direction in that plane will do.
  const ux = across < lean ? 1 : -axis.y / lean, uy = across < lean ? 0 : axis.x / lean
  // A point at the angle t from u is this deep: axis.z * height + wide * lean * sin t.
  const hidden = (-axis.z * height) / (wide * lean)
  if (hidden >= 1) return
  const from = hidden <= -1 ? -Math.PI / 2 : Math.asin(hidden)
  const to = hidden <= -1 ? (Math.PI * 3) / 2 : Math.PI - from
  const flat = Math.abs(axis.z) * wide * r
  const way = axis.z > 0 ? -1 : 1
  const x = cx + axis.x * height * r, y = cy - axis.y * height * r
  const turned = Math.atan2(-uy, ux)
  const piece = (a: number, b: number) => {
    if (b <= a) return
    const px = wide * r * Math.cos(a), py = flat * Math.sin(way * a)
    ctx.moveTo(x + px * ux + py * uy, y - px * uy + py * ux)
    ctx.ellipse(x, y, wide * r, flat, turned, way * a, way * b, way < 0)
  }
  if (!about) return piece(from, to)
  const mid = Math.atan2((-axis.z * axis.x * about.x - axis.z * axis.y * about.y) / lean + lean * about.z, ux * about.x + uy * about.y)
  for (const round of [0, Math.PI * 2]) piece(Math.max(from, mid + round - span), Math.min(to, mid + round + span))
}

/** Last camera angle, kept across Home <-> Detail visits so returning does not snap back. */
let savedView: { lon: number; lat: number; fleet: string } | null = null

export type Country = { code: string; count: number; online: number }

/**
 * The fleet on a globe: a soft paper sphere lit from the upper left, the land a
 * weave of fine ink dots lying on it, flatter the further they turn away, and
 * each country with nodes a terracotta bead with a ring spreading from it over
 * the surface. No WebGL and no map tiles -- some two thousand dots a frame on a
 * 2D canvas, from a list of which are land that ships in the bundle.
 *
 * Drag to turn it; left alone it turns slowly by itself. A marker is one
 * country's nodes: hover names it, click filters the list to it, and the globe
 * turns to face whichever country is selected.
 */
export function Globe({ countries, selected, onPick, late = false }: {
  /** The countries with nodes; each this theme has a place for gets a marker. */
  countries: Country[]
  /** The country the list is narrowed to, if any. */
  selected: string | null
  onPick: (code: string | null) => void
  /** Whether its place stood empty first (Late.tsx). */
  late?: boolean
}) {
  // A country with no place in the table still has its chip; it only lacks a
  // marker. The table is here, in the globe's own file, rather than in the
  // page's: a site without the globe never fetches it.
  const markers = useMemo(
    () =>
      countries.flatMap<Marker>((r) => {
        const place = placeOf(r.code)
        return place ? [{ ...r, lat: place[0], lon: place[1] }] : []
      }),
    [countries],
  )
  const canvasRef = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    if (late) arrive(canvasRef.current)
  }, [late])
  // What the pointer is on, for the label beside it; `width` is the globe's own.
  const [tip, setTip] = useState<{ code: string; x: number; y: number; width: number } | null>(null)

  // The loop below lives as long as the component and reads these each frame:
  // restarting it on every push of node data would reset the view.
  const live = useRef({ markers, selected, onPick })
  // Restarts the loop if it has come to rest (`tick`): new markers or a new
  // selection may move the view or start the rings pulsing.
  const wakeRef = useRef<(() => void) | null>(null)
  useEffect(() => {
    live.current = { markers, selected, onPick }
    wakeRef.current?.()
  })

  useLayoutEffect(() => {
    const canvas = canvasRef.current!
    const ctx = canvas.getContext("2d")
    if (!ctx) return
    const reduced = matchMedia("(prefers-reduced-motion: reduce)")

    // The view: the longitude and latitude at the centre of the disc. Seed from
    // the previous visit or the active fleet immediately so frame 0 draws right
    // inside this layout effect (no blank frame in a route view transition).
    const initialMarkers = live.current.markers
    const initialSelected = live.current.selected
    const initialFleet = initialMarkers.map((m) => `${m.code}${m.count}`).join()
    let regions: Region[] = initialMarkers.length ? regionsOf(initialMarkers) : []
    // `own` is what the globe is turned to; `lat` is that with what a drag was lent.
    const view = { lon: 105, lat: 20, own: 20, lent: 0, size: 0, fleet: "" }
    if (savedView && savedView.fleet === initialFleet && initialFleet) {
      view.lon = savedView.lon
      view.own = savedView.lat
      view.fleet = initialFleet
    } else if (initialMarkers.length) {
      const pick = initialSelected ? initialMarkers.find((m) => m.code === initialSelected) : undefined
      const centre = pick ? { lon: wrapLon(pick.lon), lat: clamp(pick.lat, -50, 50) } : front(regions)
      view.lon = centre.lon
      view.own = centre.lat
      view.fleet = initialFleet
    }
    view.lat = view.own
    // Explicit target when turning towards a picked country or updated fleet.
    let goal: { lon: number; lat: number; omega: number } | null = null
    let aimed: string | null = initialSelected
    let spin = { lon: 0, lat: 0 }
    let coasting = false
    let drag: { x: number; y: number; moved: number; lastAt: number } | null = null
    let hover: string | null = null
    let lastTip: { code: string | null; x: number; y: number } = { code: null, x: 0, y: 0 }
    let pointerInside = false
    let cursor: { x: number; y: number } | null = null
    let restUntil = savedView ? 0 : performance.now() + REST
    let colors = readColors(canvas)
    let hits: { code: string; x: number; y: number; reach: number }[] = []
    let raf = 0
    let last = performance.now()
    let inView = true
    // Whether the last frame drew a pulsing ring, the one thing that moves on a
    // globe whose view is still.
    let pulsing = false

    // Each visible dot of land as a short stroke, and the order they are drawn in.
    const most = landDots(FINE).length / 3
    const strokes = new Float32Array(most * 4)
    const kinds = new Uint8Array(most)
    const order = new Uint16Array(most)
    const ends = new Uint16Array(DEPTHS * TONES + 1)
    // What does not turn with the globe: the ball, its light and its edge.
    let stage: Stage | null = null
    // What eases from one frame to the next, by country: how far its bead is
    // raised, the side its count is to be on, and the side it is seen on.
    const marks = new Map<string, { lift: number; side: Side | null; shown: Side | null; alpha: number }>()
    let easing = false
    let drawnAt = 0

    const resize = () => {
      canvasOrigin = null
      const size = Math.floor(canvas.clientWidth)
      if (size < 40) return
      const dpr = Math.min(devicePixelRatio || 1, 2)
      const w = Math.round(size * dpr)
      if (view.size === size && canvas.width === w && canvas.height === w) return
      view.size = size
      canvas.width = w
      canvas.height = w
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      stage = null
      draw(performance.now())
    }

    const hit = (x: number, y: number) => {
      let best: (typeof hits)[number] | null = null
      for (const h of hits) {
        const d = Math.hypot(h.x - x, h.y - y)
        if (d <= h.reach && (!best || d < Math.hypot(best.x - x, best.y - y))) best = h
      }
      return best
    }

    const point = (code: string | null, x = 0, y = 0) => {
      const moved =
        code !== null &&
        (Math.abs(x - lastTip.x) > 0.5 || Math.abs(y - lastTip.y) > 0.5)
      if (code === hover && !moved) return
      hover = code
      lastTip = { code, x, y }
      canvas.style.cursor = drag ? "grabbing" : code ? "pointer" : "grab"
      setTip(code ? { code, x, y, width: view.size } : null)
    }

    const draw = (now: number) => {
      const size = view.size
      const r = size / 2 - PAD
      const cx = size / 2, cy = size / 2
      stage ??= setStage(size, canvas.width, colors)
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(stage.ball, 0, 0)
      const dpr = canvas.width / size
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      // No time passes for a globe asked to keep still: whatever eases is there at once.
      const step = reduced.matches || !drawnAt ? 1 : clamp((now - drawnAt) / EASE, 0, 1)
      drawnAt = now
      pulsing = false
      easing = false

      const cl = Math.cos(view.lon * RAD), sl = Math.sin(view.lon * RAD)
      const st = Math.sin(view.lat * RAD), ct = Math.cos(view.lat * RAD)
      /** The Earth's frame turned to the view's: x right, y up, z towards the reader. */
      const turn = (px: number, py: number, pz: number): Vec => {
        const z1 = px * sl + pz * cl
        return { x: px * cl - pz * sl, y: py * ct - z1 * st, z: py * st + z1 * ct }
      }

      // Lines of latitude and longitude, just there: over open sea nothing else shows that it turns.
      ctx.beginPath()
      for (let lat = GRID - 90; lat < 90; lat += GRID) ring(ctx, turn(0, 1, 0), Math.sin(lat * RAD), cx, cy, r)
      // From 60° south to 60° north: carried on, they would all run together at the pole.
      for (let lon = 0; lon < 360; lon += GRID) {
        const s = Math.sin(lon * RAD), c = Math.cos(lon * RAD)
        ring(ctx, turn(c, 0, -s), 0, cx, cy, r, turn(s, 0, c), (90 - GRID) * RAD)
      }
      ctx.strokeStyle = colors.land
      ctx.globalAlpha = colors.dark ? 0.085 : 0.075
      ctx.lineWidth = 1
      ctx.stroke()

      // The land. A dot lies on the surface, so it is seen the flatter the
      // further it turns away: as wide as ever along the edge, and narrower
      // across it. A short stroke with round ends draws that for a third of what
      // an ellipse costs, and strokes of one width and one tone go down together.
      // Fewer on a phone's globe, and where the processor has to paint them.
      const spacing = r < 90 || isCardless() ? COARSE : FINE
      const points = landDots(spacing)
      const dot = Math.max(0.85, r * spacing * RAD * 0.34)
      const base = 0.24
      const lift = colors.dark ? 0.62 : 0.58
      ends.fill(0)
      let n = 0
      for (let i = 0; i < points.length; i += 3) {
        const px = points[i], py = points[i + 1], pz = points[i + 2]
        const z1 = px * sl + pz * cl
        const z = py * st + z1 * ct
        if (z <= 0.02) continue
        const x = px * cl - pz * sl
        const y = py * ct - z1 * st
        const lit = Math.max(0, x * LIGHT[0] + y * LIGHT[1] + z * LIGHT[2])
        const alpha = (base + lift * lit) * (z < 0.3 ? z / 0.3 : 1)
        const depth = Math.min(DEPTHS - 1, (z * DEPTHS) | 0)
        // Along the edge: square to the line from the centre.
        const long = Math.max(0.01, dot * (1 - (depth + 0.5) / DEPTHS)) / Math.max(1e-6, Math.hypot(x, y))
        const at = n * 4
        strokes[at] = cx + x * r - y * long
        strokes[at + 1] = cy - y * r - x * long
        strokes[at + 2] = cx + x * r + y * long
        strokes[at + 3] = cy - y * r + x * long
        const kind = depth * TONES + Math.min(TONES - 1, (alpha * TONES) | 0)
        kinds[n++] = kind
        ends[kind + 1]++
      }
      for (let k = 1; k < ends.length; k++) ends[k] += ends[k - 1]
      // `ends[k]` is now where kind k starts; filling the order moves it to where it ends.
      for (let i = 0; i < n; i++) order[ends[kinds[i]]++] = i
      ctx.strokeStyle = colors.land
      ctx.lineCap = "round"
      for (let k = 0, i = 0; k < DEPTHS * TONES; k++) {
        if (i === ends[k]) continue
        ctx.globalAlpha = ((k % TONES) + 0.5) / TONES
        ctx.lineWidth = 2 * dot * ((((k / TONES) | 0) + 0.5) / DEPTHS)
        ctx.beginPath()
        for (; i < ends[k]; i++) {
          const at = order[i] * 4
          ctx.moveTo(strokes[at], strokes[at + 1])
          ctx.lineTo(strokes[at + 2], strokes[at + 3])
        }
        ctx.stroke()
      }

      // Markers, the selected and the hovered last so they sit on top. Smaller
      // on a phone's globe, where at full size neighbours run together.
      const { markers, selected } = live.current
      const scale = clamp(r / 125, 0.72, 1)
      const rank = (m: Marker) => Number(m.code === selected) * 2 + Number(m.code === hover)
      hits = []
      const beads: (Bead & { near: number })[] = []
      for (const m of [...markers].sort((a, b) => rank(a) - rank(b))) {
        const p = Math.cos(m.lat * RAD)
        const { x: vx, y: vy, z } = turn(p * Math.sin(m.lon * RAD), Math.sin(m.lat * RAD), p * Math.cos(m.lon * RAD))
        let mark = marks.get(m.code)
        if (!mark) marks.set(m.code, (mark = { lift: 0, side: null, shown: null, alpha: 0 }))
        const near = limb(z)
        if (near <= 0) {
          mark.side = mark.shown = null
          mark.alpha = 0
          continue
        }
        const x = cx + vx * r, y = cy - vy * r
        const up = Number(m.code === selected || m.code === hover)
        if (mark.lift !== up) {
          mark.lift = up > mark.lift ? Math.min(up, mark.lift + step) : Math.max(up, mark.lift - step)
          if (mark.lift !== up) easing = true
        }
        const bead = (3.2 + Math.min(2.2, (m.count - 1) * 0.55) + mark.lift) * scale
        // The bead with the bare sphere round it, or the ring round one that is raised.
        const reach = bead + 1.6 + mark.lift * 3.6
        const color = m.online > 0 ? colors.marker : colors.offline

        if (m.online > 0 && !reduced.matches) {
          pulsing = true
          const t = (now / 2800 + phase(m.code)) % 1
          const wide = reach + t * 13 * scale
          ctx.globalAlpha = (1 - t) * (1 - t) * 0.65 * near
          ctx.strokeStyle = color
          ctx.lineWidth = 1.25
          ctx.beginPath()
          // Over the surface, so flattened as the land is.
          ctx.ellipse(x, y, wide * z, wide, Math.atan2(-vy, vx), 0, Math.PI * 2)
          ctx.stroke()
        }
        ctx.globalAlpha = Math.min(near, WHOLE)
        if (colors.dark && m.online > 0) {
          const glow = bead * 4.5
          ctx.drawImage(stage.glow, x - glow, y - glow, glow * 2, glow * 2)
        }
        // Clear of the land by a ring of bare sphere, in the light it has there.
        ctx.fillStyle = stage.paint
        ctx.beginPath()
        ctx.arc(x, y, bead + 1.6, 0, Math.PI * 2)
        ctx.fill()
        ctx.fillStyle = color
        ctx.beginPath()
        ctx.arc(x, y, bead, 0, Math.PI * 2)
        ctx.fill()
        if (mark.lift > 0) {
          ctx.globalAlpha = near * mark.lift
          ctx.strokeStyle = colors.fg
          ctx.lineWidth = 1.25
          ctx.beginPath()
          ctx.arc(x, y, reach - 0.6, 0, Math.PI * 2)
          ctx.stroke()
        }
        // Its count, further in: at the very edge it would hang in the air beside
        // the globe. Until then others only keep clear of the bead.
        const inside = limb(z - 0.12)
        beads.push({ code: m.code, count: inside > 0 ? m.count : 0, x, y, reach, raised: up > 0, near: inside })
        // Nor is there anything to point at until it can be seen.
        if (near > 0.15) hits.push({ code: m.code, x, y, reach: Math.max(12, bead + 6) })
      }
      drawCounts(beads, cx, cy, step)
      ctx.globalAlpha = 1
      if (cursor && !drag && pointerInside) {
        const h = hit(cursor.x, cursor.y)
        point(h?.code ?? null, h?.x, h?.y)
      }
    }

    /**
     * How many nodes each marker stands for, beside its bead (`placeCounts`).
     * Set after every bead is down, so a later bead cannot cover an earlier
     * count. One that has to change sides, or finds no room, goes before it
     * comes back.
     */
    const drawCounts = (beads: (Bead & { near: number })[], cx: number, cy: number, step: number) => {
      const px = Math.round(10 + Math.min(2, view.size / 200))
      const had = new Map<string, Side>()
      for (const [code, mark] of marks) if (mark.side) had.set(code, mark.side)
      const placed = new Map(placeCounts(beads, px, cx, cy, had).map((c) => [c.code, c.side]))
      ctx.font = `600 ${px}px "Geist Mono Variable", ui-monospace, monospace`
      ctx.textBaseline = "middle"
      ctx.textAlign = "center"
      ctx.lineJoin = "round"
      ctx.lineWidth = 3
      for (const b of beads) {
        const mark = marks.get(b.code)!
        mark.side = placed.get(b.code) ?? null
        if (mark.shown !== mark.side) {
          mark.alpha = Math.max(0, mark.alpha - step)
          if (mark.alpha === 0) mark.shown = mark.side
        }
        if (mark.shown === mark.side && mark.side) mark.alpha = Math.min(1, mark.alpha + step)
        if (mark.shown !== mark.side || (mark.side && mark.alpha < 1)) easing = true
        if (!mark.shown || !mark.alpha || !b.near) continue
        const at = countSpot(b, mark.shown, px)
        const x = at.x + at.width / 2
        ctx.globalAlpha = Math.min(b.near * mark.alpha, WHOLE)
        ctx.strokeStyle = stage!.paint
        ctx.strokeText(String(b.count), x, at.y)
        ctx.fillStyle = colors.fg
        ctx.fillText(String(b.count), x, at.y)
      }
    }

    const tick = (now: number) => {
      raf = 0
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000))
      last = now
      // Off screen the loop has stopped (see `seen` below) until it is back.
      if (!inView) return
      if (!view.size) {
        raf = requestBeat(tick)
        return
      }
      const { markers, selected } = live.current
      // Set where the view is braked to a halt and nothing will start it moving
      // again without an event that wakes the loop.
      let settled = false
      // Cruising on its own, or at rest: slow enough for 30 frames a second.
      let calm = false

      // Cluster the fleet eastward and anchor on the largest group; on first load
      // face it (or the initially selected country) without an intro whip.
      const fleet = markers.map((m) => `${m.code}${m.count}`).join()
      if (fleet !== view.fleet && markers.length) {
        regions = regionsOf(markers)
        const pick = selected ? markers.find((m) => m.code === selected) : undefined
        const centre = pick
          ? { lon: wrapLon(pick.lon), lat: clamp(pick.lat, -50, 50) }
          : front(regions)
        if (!view.fleet) {
          view.lon = centre.lon
          view.own = centre.lat
          aimed = selected
          goal = null
          coasting = false
        } else if (!selected) {
          goal = { ...front(regions), omega: AIM_OMEGA }
          coasting = false
        }
        view.fleet = fleet
      }

      // Trigger a spring turn only when `selected` actually changes, so dragging
      // the globe while a country chip is active won't snap back on release.
      if (selected !== aimed) {
        aimed = selected
        const target = selected ? markers.find((m) => m.code === selected) : undefined
        if (target) {
          goal = { lon: wrapLon(target.lon), lat: clamp(target.lat, -50, 50), omega: AIM_OMEGA }
          coasting = false
        }
      }

      // Let go, the globe gives back the tilt a drag was lent, whatever else moves it.
      if (!drag && view.lent) view.lent = giveBack(view, reduced.matches ? Infinity : dt).lent
      const steady = view.lent === 0

      if (drag) {
        // Pointer drag directly drives the sphere; any previous target or coasting is void.
        goal = null
        coasting = false
      } else if (goal) {
        const nextLon = springStep(view.lon, spin.lon, goal.lon, goal.omega, dt, true)
        const nextLat = springStep(view.own, spin.lat, goal.lat, goal.omega, dt, false)
        view.lon = nextLon.value
        view.own = clamp(nextLat.value, -TILT, TILT)
        spin = { lon: nextLon.velocity, lat: nextLat.velocity }
        if (
          // Asked for less motion, it faces the country at once.
          reduced.matches ||
          Math.abs(shortestArc(view.lon, goal.lon)) < 0.15 &&
          Math.abs(goal.lat - view.own) < 0.15 &&
          Math.hypot(spin.lon, spin.lat) < 0.35
        ) {
          view.lon = goal.lon
          view.own = goal.lat
          spin = { lon: 0, lat: 0 }
          goal = null
        }
      } else if (coasting) {
        // Frame-rate-independent integral of exponential flick friction.
        const decay = Math.exp(-dt * COAST_DRAG)
        const avg = (1 - decay) / (COAST_DRAG * Math.max(dt, 1e-6))
        view.lon = wrapLon(view.lon + spin.lon * dt * avg)
        view.own = clamp(view.own + spin.lat * dt * avg, -TILT, TILT)
        spin = { lon: spin.lon * decay, lat: spin.lat * decay }
        // Hand seamlessly back into continuous cruise when flick speed drops below it (or settles).
        if (
          (!selected && !pointerInside && !reduced.matches && now >= restUntil &&
            spin.lon > 0 && spin.lon <= cruiseSpeed(regions, view.lon) && Math.abs(spin.lat) < 4) ||
          Math.hypot(spin.lon, spin.lat) <= 1.5
        ) {
          coasting = false
        }
      } else if (pointerInside || now < restUntil || reduced.matches || selected !== null) {
        // Hover, post-drag rest, reduced motion, or an active country filter gently
        // brakes residual motion rather than drifting away.
        const brake = Math.exp(-dt * 9)
        view.lon = wrapLon(view.lon + spin.lon * dt)
        view.own = clamp(view.own + spin.lat * dt, -TILT, TILT)
        spin = {
          lon: Math.abs(spin.lon * brake) < 0.05 ? 0 : spin.lon * brake,
          lat: Math.abs(spin.lat * brake) < 0.05 ? 0 : spin.lat * brake,
        }
        // A rest after a drag runs out by the clock, and the cruise then
        // resumes, so only the other reasons to hold still can settle it.
        calm = steady && spin.lon === 0 && spin.lat === 0
        settled = calm && (pointerInside || reduced.matches || selected !== null)
      } else {
        calm = steady
        // Uninterrupted eastward cruise, slower over the nodes, gently tilting
        // latitude towards whichever fleet cluster faces front.
        spin.lon += (cruiseSpeed(regions, view.lon) - spin.lon) * (1 - Math.exp(-dt * 2.4))
        view.lon = wrapLon(view.lon + spin.lon * dt)
        const targetLat = cruiseLat(regions, view.lon)
        const nextLat = springStep(view.own, spin.lat, targetLat, 1.5, dt, false)
        view.own = clamp(nextLat.value, -TILT, TILT)
        spin.lat = nextLat.velocity
      }
      view.lat = tilted(view.own, view.lent)

      // The palette is read when it changes rather than listened for: at once
      // when light, dark or the scene flips, and every frame while it blends
      // (lib/palette.ts), so the globe changes with the page.
      const root = document.documentElement
      const blending = root.classList.contains("palette-fade")
      if (
        blending ||
        colors.dark !== root.classList.contains("dark") ||
        colors.wraith !== root.classList.contains("wraith")
      ) {
        colors = readColors(canvas)
        stage = null
      }
      draw(now)
      // Still, with no ring pulsing, no count or bead on its way and no blend
      // under way -- reduced motion, or a country picked whose nodes are all
      // offline: each further frame would draw the same picture, so the loop
      // stops until `wake`.
      if (settled && !pulsing && !easing && !blending) return
      // Calm, it is drawn 30 times a second, in step with the scene behind it
      // (lib/beat.ts): some 2,000 dots a frame, and nothing in it quick enough for
      // the eye to tell from 60. A drag, a flick or an aim runs at the display's rate.
      raf = calm ? requestBeat(tick) : requestAnimationFrame(tick)
    }
    const wake = () => {
      if (raf > 0 || !inView) return
      // Waiting for the beat, it answers on the next frame instead.
      if (raf < 0) cancelFrame(raf)
      else last = drawnAt = performance.now()
      raf = requestAnimationFrame(tick)
    }
    wakeRef.current = wake

    let canvasOrigin: { left: number; top: number } | null = null
    const clearOrigin = () => {
      canvasOrigin = null
    }
    const readOrigin = () => {
      const box = canvas.getBoundingClientRect()
      return (canvasOrigin = { left: box.left, top: box.top })
    }
    const at = (e: PointerEvent) => {
      const box = canvasOrigin ?? readOrigin()
      return { x: e.clientX - box.left, y: e.clientY - box.top }
    }

    const down = (e: PointerEvent) => {
      // The right button opens the browser's menu; it picks no country.
      if (e.button !== 0) return
      wake()
      readOrigin()
      const p = at(e)
      const t = performance.now()
      drag = { ...p, moved: 0, lastAt: t }
      spin = { lon: 0, lat: 0 }
      goal = null
      coasting = false
      restUntil = Infinity
      if (e.pointerType !== "touch") cursor = p
      canvas.setPointerCapture(e.pointerId)
      canvas.style.cursor = "grabbing"
    }
    const move = (e: PointerEvent) => {
      // Not dragging, a frame on its way will do: woken for every move, a globe
      // at rest was drawn as often as the pointer reported itself.
      if (drag || !raf) wake()
      const p = at(e)
      if (e.pointerType !== "touch") cursor = p
      if (!drag) {
        if (e.pointerType !== "touch") pointerInside = true
        const h = hit(p.x, p.y)
        point(h?.code ?? null, h?.x, h?.y)
        return
      }
      const now = performance.now()
      const dx = p.x - drag.x
      const dy = p.y - drag.y
      const dtMove = Math.max(0.002, (now - drag.lastAt) / 1000)
      const radius = Math.max(20, view.size / 2 - PAD), mid = view.size / 2
      const spot = (at: { x: number; y: number }) => ({ x: (at.x - mid) / radius, y: (mid - at.y) / radius })
      const turned = grab(view, spot(drag), spot(p))
      const dLon = shortestArc(view.lon, turned.lon)
      // Not the tilt it was lent: a level flick would carry on over the pole.
      const dLat = (turned.own ?? turned.lat) - view.own
      Object.assign(view, turned)
      // Polling-rate-independent EMA velocity (tau = 30ms); a stationary pause zeroes inertia.
      if (dtMove < 0.08) {
        const alpha = 1 - Math.exp(-dtMove / 0.03)
        const instLon = clamp(dLon / dtMove, -360, 360)
        const instLat = clamp(dLat / dtMove, -240, 240)
        spin = {
          lon: spin.lon + (instLon - spin.lon) * alpha,
          lat: spin.lat + (instLat - spin.lat) * alpha,
        }
      } else {
        spin = { lon: 0, lat: 0 }
      }
      drag = { ...p, moved: drag.moved + Math.hypot(dx, dy), lastAt: now }
      if (drag.moved > 4) point(null)
    }
    const up = (e: PointerEvent) => {
      wake()
      if (!drag) return
      const p = at(e)
      const age = (performance.now() - drag.lastAt) / 1000
      if (e.type !== "pointercancel" && drag.moved <= 4) {
        const h = hit(p.x, p.y)
        const { selected, onPick } = live.current
        if (h) onPick(h.code === selected ? null : h.code)
        else if (selected) onPick(null)
        spin = { lon: 0, lat: 0 }
        coasting = false
      } else {
        // Decay inertia if the user paused briefly before lifting the pointer.
        const holdDecay = age > 0.09 ? 0 : Math.exp(-Math.max(0, age - 0.016) / 0.03)
        // Asked for less motion, it stops where it was let go.
        spin = reduced.matches ? { lon: 0, lat: 0 } : { lon: spin.lon * holdDecay, lat: spin.lat * holdDecay }
        coasting = Math.hypot(spin.lon, spin.lat) > 1.5
      }
      drag = null
      restUntil = performance.now() + REST
      canvas.style.cursor = hover ? "pointer" : "grab"
    }
    const enter = (e: PointerEvent) => {
      wake()
      readOrigin()
      if (e.pointerType !== "touch") pointerInside = true
    }
    const leave = () => {
      wake()
      canvasOrigin = null
      pointerInside = false
      cursor = null
      if (!drag) point(null)
    }

    const sized = new ResizeObserver(resize)
    sized.observe(canvas)
    // Zooming the browser changes the pixels under the globe, not its size.
    addEventListener("resize", resize)
    // Off screen nothing runs: the loop is stopped, and started again, from
    // the moment it left, when the globe comes back. A tab that is not showing
    // gets no frames anyway.
    const seen = new IntersectionObserver(([entry]) => {
      const was = inView
      inView = entry.isIntersecting
      if (inView && !was) {
        last = drawnAt = performance.now()
        if (!raf) raf = requestAnimationFrame(tick)
      } else if (!inView && raf) {
        cancelFrame(raf)
        raf = 0
      }
    })
    seen.observe(canvas)
    addEventListener("scroll", clearOrigin, { passive: true, capture: true })
    canvas.addEventListener("pointerdown", down)
    canvas.addEventListener("pointermove", move)
    canvas.addEventListener("pointerup", up)
    canvas.addEventListener("pointercancel", up)
    canvas.addEventListener("pointerenter", enter)
    canvas.addEventListener("pointerleave", leave)
    registerGlobeSync(() => {
      colors = readColors(canvas)
      stage = null
      if (view.size) draw(performance.now())
      // A palette blend is drawn frame by frame (`tick`).
      wake()
    })
    reduced.addEventListener("change", wake)
    resize()
    raf = requestAnimationFrame(tick)

    return () => {
      savedView = view.fleet ? { lon: view.lon, lat: view.own, fleet: view.fleet } : savedView
      registerGlobeSync(null)
      wakeRef.current = null
      reduced.removeEventListener("change", wake)
      removeEventListener("scroll", clearOrigin, { capture: true })
      removeEventListener("resize", resize)
      cancelFrame(raf)
      sized.disconnect()
      seen.disconnect()
      canvas.removeEventListener("pointerdown", down)
      canvas.removeEventListener("pointermove", move)
      canvas.removeEventListener("pointerup", up)
      canvas.removeEventListener("pointercancel", up)
      canvas.removeEventListener("pointerenter", enter)
      canvas.removeEventListener("pointerleave", leave)
    }
  }, [])

  const pointed = tip && markers.find((m) => m.code === tip.code)

  return (
    // Smaller on a phone, where at full size it would be a screen of its own at
    // the foot of the list. A press on the globe turns it or picks
    // a country; it is not a throw of food into the pond behind.
    <div
      data-pond-ignore=""
      data-sky-ignore=""
      // The same box as its stand-in in Regions.tsx, so nothing moves as it loads.
      className="relative mx-auto aspect-square w-full max-w-[17rem] lg:max-w-[19rem]"
    >
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={`节点分布：${markers.map((m) => `${countryName(m.code)} ${m.count} 台`).join("，") || "暂无节点"}`}
        // Sideways drags turn the globe; an up-and-down one still scrolls the
        // page, or a phone could not get past it.
        className="size-full cursor-grab touch-pan-y select-none"
      />
      {pointed && (
        <GlobeTip
          name={countryName(pointed.code)}
          count={pointed.count}
          online={pointed.online}
          x={tip.x}
          y={tip.y}
          globeWidth={tip.width}
        />
      )}
    </div>
  )
}

/**
 * Marker tooltip measured to its own width so long country names stay inside
 * small phone globes, and flipped below high-latitude beads near the top rim.
 */
function GlobeTip({
  name,
  count,
  online,
  x,
  y,
  globeWidth,
}: {
  name: string
  count: number
  online: number
  x: number
  y: number
  globeWidth: number
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(0)
  useLayoutEffect(() => {
    if (ref.current) setW(ref.current.offsetWidth)
  }, [name, count, online])
  const half = w ? w / 2 : 48
  const left = w >= globeWidth ? globeWidth / 2 : clamp(x, half + 4, Math.max(half + 4, globeWidth - half - 4))
  const below = y < 38
  return (
    <div
      ref={ref}
      style={{ left, top: y, visibility: w ? "visible" : "hidden" }}
      className={cn(
        "pointer-events-none absolute z-10 -translate-x-1/2 rounded-md border bg-popover px-2 py-1 text-xs whitespace-nowrap shadow-sm",
        below ? "translate-y-3" : "-translate-y-[calc(100%+12px)]",
      )}
    >
      <span className="font-medium">{name}</span>
      <span className="tnum ml-1.5 text-muted-foreground">
        {count} 台{online < count ? ` · ${online} 在线` : ""}
      </span>
    </div>
  )
}
