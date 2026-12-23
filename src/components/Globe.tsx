import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"

import { countryName } from "@/lib/countries"
import { placeOf } from "@/lib/places"
import {
  cruiseLat,
  cruiseSpeed,
  lattice,
  type Region,
  regionsOf,
  shortestArc,
  springStep,
  wrapLon,
} from "@/lib/globe"
import { LAND_BITS, LAND_H, LAND_W } from "@/lib/land"
import { registerGlobeSync } from "@/lib/palette"
import { cn } from "@/lib/utils"

/** The nodes of one country, at the point that stands for it. */
export type Marker = { code: string; lat: number; lon: number; count: number; online: number }

const RAD = Math.PI / 180
const DEG = 180 / Math.PI
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)

// One bit a cell, unpacked on first use: the page may never draw a globe.
let land: Uint8Array | null = null

/** 1 where the one-degree cell holding (lat, lon) is land. */
function isLand(lat: number, lon: number): number {
  land ??= Uint8Array.from(atob(LAND_BITS), (c) => c.charCodeAt(0))
  const i = Math.floor(((((lon + 180) % 360) + 360) % 360) * (LAND_W / 360))
  const j = clamp(Math.floor((90 - lat) * (LAND_H / 180)), 0, LAND_H - 1)
  const k = j * LAND_W + i
  return (land[k >> 3] >> (7 - (k & 7))) & 1
}

/** Degrees between neighbouring dots of land. */
const SPACING = 2.3

// The land as dots on the sphere, unit vectors in the Earth's own frame: the
// dots of an even lattice (lib/globe.ts) that fall on land, short of the poles.
let dots: Float32Array | null = null
function landDots(): Float32Array {
  if (dots) return dots
  const out: number[] = []
  const all = lattice(SPACING)
  for (let i = 0; i < all.length; i += 3) {
    const lat = Math.asin(all[i + 1]) * DEG
    if (Math.abs(lat) <= 82 && isLand(lat, Math.atan2(all[i], all[i + 2]) * DEG)) out.push(all[i], all[i + 1], all[i + 2])
  }
  return (dots = new Float32Array(out))
}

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
    offline: read("--offline", "#9a958e"),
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

/**
 * The fleet on a globe: a soft paper sphere lit from the upper left, the land a
 * weave of fine ink dots that shrink and fade towards the rim, and each country
 * with nodes a terracotta bead with a ring pulsing out of it. No WebGL and no
 * map tiles -- a thousand dots a frame on a 2D canvas, from a bitmap of the
 * coastlines that ships in the bundle.
 *
 * Drag to turn it; left alone it turns slowly by itself. A marker is one
 * country's nodes: hover names it, click filters the list to it, and the globe
 * turns to face whichever country is selected.
 */
/** Last camera angle, kept across Home <-> Detail visits so returning does not snap back. */
let savedView: { lon: number; lat: number; fleet: string } | null = null

export type Country = { code: string; count: number; online: number }

export function Globe({ countries, selected, onPick }: {
  /** The countries with nodes; each this theme has a place for gets a marker. */
  countries: Country[]
  /** The country the list is narrowed to, if any. */
  selected: string | null
  onPick: (code: string | null) => void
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
    const points = landDots()

    // The view: the longitude and latitude at the centre of the disc. Seed from
    // the previous visit or the active fleet immediately so frame 0 draws right
    // inside this layout effect (no blank frame in a route view transition).
    const initialMarkers = live.current.markers
    const initialSelected = live.current.selected
    const initialFleet = initialMarkers.map((m) => `${m.code}${m.count}`).join()
    let regions: Region[] = initialMarkers.length ? regionsOf(initialMarkers) : []
    const view = { lon: 105, lat: 20, size: 0, fleet: "" }
    if (savedView && savedView.fleet === initialFleet && initialFleet) {
      view.lon = savedView.lon
      view.lat = savedView.lat
      view.fleet = initialFleet
    } else if (initialMarkers.length) {
      const pick = initialSelected ? initialMarkers.find((m) => m.code === initialSelected) : undefined
      const centre = pick ? { lon: wrapLon(pick.lon), lat: clamp(pick.lat, -50, 50) } : regions[0]
      if (centre) {
        view.lon = centre.lon
        view.lat = centre.lat
      }
      view.fleet = initialFleet
    }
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
    // Cruising on its own, the globe is drawn at 30 frames a second, as the
    // scenes are: some 1,050 dots a frame, and the turn too slow for the eye to
    // tell from 60. A drag, a flick or an aim runs at the display's rate.
    let cruising = false
    let drawnAt = 0
    let inView = true
    // Whether the last frame drew a pulsing ring, the one thing that moves on a
    // globe whose view is still.
    let pulsing = false

    const BUCKETS = 16
    const maxDots = points.length / 3
    const bucketBuf = Array.from({ length: BUCKETS }, () => new Float32Array(maxDots * 3))
    const bucketLen = new Int32Array(BUCKETS)
    let cachedGrad: { key: string; halo: CanvasGradient; shade: CanvasGradient; glow: CanvasGradient } | null = null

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
      cachedGrad = null
      draw(performance.now())
    }

    /** A place on the Earth in the view's own frame: x right, y up, z towards the reader. */
    const project = (lat: number, lon: number) => {
      const p = lat * RAD, l = (lon - view.lon) * RAD
      const x = Math.cos(p) * Math.sin(l), y0 = Math.sin(p), z0 = Math.cos(p) * Math.cos(l)
      const s = Math.sin(view.lat * RAD), c = Math.cos(view.lat * RAD)
      return { x, y: y0 * c - z0 * s, z: y0 * s + z0 * c }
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
      ctx.clearRect(0, 0, size, size)
      pulsing = false

      // A faint halo round the sphere, then the sphere: paper, lighter where the
      // light falls and darker away from it, so it stands as a ball rather than
      // lies as a disc.
      const gradKey = `${size}:${colors.dark ? 1 : 0}:${colors.wraith ? 1 : 0}`
      if (!cachedGrad || cachedGrad.key !== gradKey) {
        const haloColor = colors.dark
          ? colors.wraith ? "rgba(216,223,220,0.07)" : "rgba(255,247,240,0.07)"
          : colors.wraith ? "rgba(29,35,33,0.06)" : "rgba(38,37,35,0.06)"
        const halo = ctx.createRadialGradient(cx, cy, r * 0.96, cx, cy, r + PAD)
        halo.addColorStop(0, haloColor)
        halo.addColorStop(1, "rgba(0,0,0,0)")

        const ink = colors.dark ? "0,0,0" : colors.wraith ? "29,35,33" : "58,48,36"
        const lx = cx + LIGHT[0] * r * 0.62, ly = cy - LIGHT[1] * r * 0.62
        const shade = ctx.createRadialGradient(lx, ly, r * 0.5, lx, ly, r * 1.42)
        shade.addColorStop(0, `rgba(${ink},0)`)
        shade.addColorStop(0.55, `rgba(${ink},${colors.dark ? 0.16 : 0.035})`)
        shade.addColorStop(1, `rgba(${ink},${colors.dark ? 0.5 : 0.17})`)
        const light = colors.dark ? (colors.wraith ? "216,223,220" : "255,247,240") : "255,255,255"
        const glow = ctx.createRadialGradient(lx, ly, 0, lx, ly, r * 0.95)
        glow.addColorStop(0, `rgba(${light},${colors.dark ? 0.075 : 0.5})`)
        glow.addColorStop(1, `rgba(${light},0)`)
        cachedGrad = { key: gradKey, halo, shade, glow }
      }
      ctx.fillStyle = cachedGrad.halo
      ctx.fillRect(0, 0, size, size)

      ctx.beginPath()
      ctx.arc(cx, cy, r, 0, Math.PI * 2)
      ctx.fillStyle = colors.globe
      ctx.fill()
      ctx.fillStyle = cachedGrad.shade
      ctx.fill()
      ctx.fillStyle = cachedGrad.glow
      ctx.fill()

      // The land, grouped into opacity buckets to cut draw calls from ~1200 to <= 10.
      const cl = Math.cos(view.lon * RAD), sl = Math.sin(view.lon * RAD)
      const st = Math.sin(view.lat * RAD), ct = Math.cos(view.lat * RAD)
      const dot = Math.max(0.9, r * SPACING * RAD * 0.34)
      bucketLen.fill(0)
      const baseAlpha = colors.dark ? 0.22 : 0.2
      const litScale = colors.dark ? 0.6 : 0.55
      for (let i = 0; i < points.length; i += 3) {
        const px = points[i], py = points[i + 1], pz = points[i + 2]
        // Turned to the view's longitude, then tilted to its latitude.
        const x = px * cl - pz * sl
        const z1 = px * sl + pz * cl
        const z = py * st + z1 * ct
        if (z <= 0.02) continue
        const y = py * ct - z1 * st
        const lit = Math.max(0, x * LIGHT[0] + y * LIGHT[1] + z * LIGHT[2])
        const rim = z < 0.35 ? (z / 0.35) ** 1.3 : 1
        const alpha = clamp((baseAlpha + litScale * lit) * rim, 0, 0.999)
        const b = (alpha * BUCKETS) | 0
        const idx = bucketLen[b]
        const buf = bucketBuf[b]
        buf[idx] = cx + x * r
        buf[idx + 1] = cy - y * r
        buf[idx + 2] = dot * (0.45 + 0.55 * z)
        bucketLen[b] = idx + 3
      }
      ctx.fillStyle = colors.land
      for (let b = 0; b < BUCKETS; b++) {
        const len = bucketLen[b]
        if (!len) continue
        const buf = bucketBuf[b]
        ctx.globalAlpha = (b + 0.5) / BUCKETS
        ctx.beginPath()
        for (let k = 0; k < len; k += 3) {
          const px = buf[k], py = buf[k + 1], pr = buf[k + 2]
          ctx.moveTo(px + pr, py)
          ctx.arc(px, py, pr, 0, Math.PI * 2)
        }
        ctx.fill()
      }
      ctx.globalAlpha = 1

      // The rim.
      ctx.beginPath()
      ctx.arc(cx, cy, r, 0, Math.PI * 2)
      ctx.strokeStyle = colors.fg
      ctx.globalAlpha = colors.dark ? 0.16 : 0.12
      ctx.lineWidth = 1
      ctx.stroke()

      // Markers, the selected and the hovered last so they sit on top.
      const { markers, selected } = live.current
      const rank = (m: Marker) => Number(m.code === selected) * 2 + Number(m.code === hover)
      hits = []
      // The counts are set after every bead is down, so a later bead cannot
      // cover an earlier count.
      const counts: { count: number; x: number; y: number; bead: number; near: number }[] = []
      for (const m of [...markers].sort((a, b) => rank(a) - rank(b))) {
        const p = project(m.lat, m.lon)
        if (p.z < 0.08) continue
        const x = cx + p.x * r, y = cy - p.y * r
        const active = m.code === selected || m.code === hover
        const bead = 3.2 + Math.min(2.2, (m.count - 1) * 0.55) + (active ? 1 : 0)
        // Fading out towards the rim, where a marker is about to go behind.
        const near = Math.min(1, p.z * 3.5)
        const color = m.online > 0 ? colors.marker : colors.offline

        if (m.online > 0 && !reduced.matches) {
          pulsing = true
          const t = (now / 2800 + phase(m.code)) % 1
          ctx.globalAlpha = (1 - t) * (1 - t) * 0.65 * near
          ctx.strokeStyle = color
          ctx.lineWidth = 1.25
          ctx.beginPath()
          ctx.arc(x, y, bead + 1 + t * 14, 0, Math.PI * 2)
          ctx.stroke()
        }
        ctx.globalAlpha = near
        ctx.fillStyle = colors.globe
        ctx.beginPath()
        ctx.arc(x, y, bead + 1.6, 0, Math.PI * 2)
        ctx.fill()
        ctx.fillStyle = color
        ctx.beginPath()
        ctx.arc(x, y, bead, 0, Math.PI * 2)
        ctx.fill()
        if (m.count > 1) counts.push({ count: m.count, x, y, bead, near })
        if (active) {
          ctx.strokeStyle = colors.fg
          ctx.lineWidth = 1.25
          ctx.beginPath()
          ctx.arc(x, y, bead + 4.5, 0, Math.PI * 2)
          ctx.stroke()
        }
        hits.push({ code: m.code, x, y, reach: Math.max(12, bead + 6) })
      }
      drawCounts(counts, cx, cy)
      ctx.globalAlpha = 1
      if (cursor && !drag && pointerInside) {
        const h = hit(cursor.x, cursor.y)
        point(h?.code ?? null, h?.x, h?.y)
      }
    }

    /**
     * How many nodes a marker stands for, beside its bead, for those with more
     * than one. Neighbouring countries (Hong Kong, Taiwan, Japan) sit a few
     * pixels apart, and their counts used to print over each other as "2",
     * "3." and "3". Each count, the largest first, takes the first place
     * clear of the beads and of the counts already set -- right of its bead,
     * then left, above, below -- and nearer its own bead than any other.
     * Failing all four it is left out: the chips below the globe and its
     * hover label still give it.
     */
    const drawCounts = (list: { count: number; x: number; y: number; bead: number; near: number }[], cx: number, cy: number) => {
      if (!list.length) return
      const px = Math.round(10 + Math.min(2, view.size / 200))
      ctx.font = `600 ${px}px "Geist Mono Variable", ui-monospace, monospace`
      ctx.textBaseline = "middle"
      ctx.textAlign = "left"
      ctx.lineWidth = 3
      type Box = { l: number; t: number; r: number; b: number }
      const taken: Box[] = list.map((m) => ({ l: m.x - m.bead - 1, t: m.y - m.bead - 1, r: m.x + m.bead + 1, b: m.y + m.bead + 1 }))
      const clear = (a: Box) => taken.every((b) => a.r <= b.l || a.l >= b.r || a.b <= b.t || a.t >= b.b)
      for (const m of [...list].sort((a, b) => b.count - a.count)) {
        const text = String(m.count)
        const w = ctx.measureText(text).width, h = px
        const gap = m.bead + 3
        // The side facing away from the globe's centre first, so a label near
        // the rim reads outward rather than back over the land.
        const sides = m.x >= cx ? ["right", "left"] : ["left", "right"]
        const vertical = m.y >= cy ? ["below", "above"] : ["above", "below"]
        let placed: { box: Box; x: number; y: number } | null = null
        for (const side of [...sides, ...vertical]) {
          const x = side === "right" ? m.x + gap : side === "left" ? m.x - gap - w : m.x - w / 2
          const y = side === "above" ? m.y - gap - h / 2 : side === "below" ? m.y + gap + h / 2 : m.y
          const box = { l: x - 1, t: y - h / 2, r: x + w + 1, b: y + h / 2 }
          // Nearer its own bead than any other, or it reads as a neighbour's.
          const mx = (box.l + box.r) / 2, my = (box.t + box.b) / 2
          const own = Math.hypot(mx - m.x, my - m.y)
          const mine = list.every((o) => o === m || Math.hypot(mx - o.x, my - o.y) > own)
          if (mine && clear(box)) {
            placed = { box, x, y }
            break
          }
        }
        if (!placed) continue
        taken.push(placed.box)
        ctx.globalAlpha = m.near
        ctx.strokeStyle = colors.globe
        ctx.strokeText(text, placed.x, placed.y)
        ctx.fillStyle = colors.fg
        ctx.fillText(text, placed.x, placed.y)
      }
    }

    const tick = (now: number) => {
      // Scheduled only while the globe is on screen: off it, the loop is
      // cancelled outright (see `seen` below) rather than woken every frame to
      // return at once.
      raf = inView ? requestAnimationFrame(tick) : 0
      if (cruising && now - drawnAt < 1000 / 30 - 2) return
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000))
      last = now
      if (!inView || !view.size) return
      const { markers, selected } = live.current
      // Set where the view is braked to a halt and nothing will start it moving
      // again without an event that wakes the loop.
      let settled = false
      cruising = false

      // Cluster the fleet eastward and anchor on the largest group; on first load
      // face it (or the initially selected country) without an intro whip.
      const fleet = markers.map((m) => `${m.code}${m.count}`).join()
      if (fleet !== view.fleet && markers.length) {
        regions = regionsOf(markers)
        const pick = selected ? markers.find((m) => m.code === selected) : undefined
        const centre = pick
          ? { lon: wrapLon(pick.lon), lat: clamp(pick.lat, -50, 50) }
          : regions[0]
        if (!view.fleet) {
          view.lon = centre.lon
          view.lat = centre.lat
          aimed = selected
          goal = null
          coasting = false
        } else if (!selected) {
          goal = { lon: regions[0].lon, lat: regions[0].lat, omega: AIM_OMEGA }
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

      if (drag) {
        // Pointer drag directly drives the sphere; any previous target or coasting is void.
        goal = null
        coasting = false
      } else if (goal) {
        const nextLon = springStep(view.lon, spin.lon, goal.lon, goal.omega, dt, true)
        const nextLat = springStep(view.lat, spin.lat, goal.lat, goal.omega, dt, false)
        view.lon = nextLon.value
        view.lat = clamp(nextLat.value, -70, 70)
        spin = { lon: nextLon.velocity, lat: nextLat.velocity }
        if (
          Math.abs(shortestArc(view.lon, goal.lon)) < 0.15 &&
          Math.abs(goal.lat - view.lat) < 0.15 &&
          Math.hypot(spin.lon, spin.lat) < 0.35
        ) {
          view.lon = goal.lon
          view.lat = goal.lat
          spin = { lon: 0, lat: 0 }
          goal = null
        }
      } else if (coasting) {
        // Frame-rate-independent integral of exponential flick friction.
        const decay = Math.exp(-dt * COAST_DRAG)
        const avg = (1 - decay) / (COAST_DRAG * Math.max(dt, 1e-6))
        view.lon = wrapLon(view.lon + spin.lon * dt * avg)
        view.lat = clamp(view.lat + spin.lat * dt * avg, -70, 70)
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
        view.lat = clamp(view.lat + spin.lat * dt, -70, 70)
        spin = {
          lon: Math.abs(spin.lon * brake) < 0.05 ? 0 : spin.lon * brake,
          lat: Math.abs(spin.lat * brake) < 0.05 ? 0 : spin.lat * brake,
        }
        // A rest after a drag runs out by the clock, and the cruise then
        // resumes, so only the other reasons to hold still can settle it.
        settled = spin.lon === 0 && spin.lat === 0 && (pointerInside || reduced.matches || selected !== null)
      } else {
        cruising = true
        // Uninterrupted eastward cruise, slower over the nodes, gently tilting
        // latitude towards whichever fleet cluster faces front.
        spin.lon += (cruiseSpeed(regions, view.lon) - spin.lon) * (1 - Math.exp(-dt * 2.4))
        view.lon = wrapLon(view.lon + spin.lon * dt)
        const targetLat = cruiseLat(regions, view.lon)
        const nextLat = springStep(view.lat, spin.lat, targetLat, 1.5, dt, false)
        view.lat = clamp(nextLat.value, -70, 70)
        spin.lat = nextLat.velocity
      }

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
      }
      draw(now)
      drawnAt = now
      // Still, with no ring pulsing and no blend under way -- reduced motion, or
      // a country picked whose nodes are all offline: each further frame would
      // draw the same picture, so the loop stops until `wake`.
      if (settled && !pulsing && !blending) {
        cancelAnimationFrame(raf)
        raf = 0
      }
    }
    const wake = () => {
      if (raf || !inView) return
      last = performance.now()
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
      wake()
      const p = at(e)
      if (e.pointerType !== "touch") cursor = p
      if (!drag) {
        if (e.pointerType !== "touch") pointerInside = true
        const h = hit(p.x, p.y)
        point(h?.code ?? null, h?.x, h?.y)
        return
      }
      const now = performance.now()
      const radius = Math.max(20, view.size / 2 - PAD)
      const dx = p.x - drag.x
      const dy = p.y - drag.y
      const dtMove = Math.max(0.002, (now - drag.lastAt) / 1000)
      const lonScale = 1 / Math.max(0.45, Math.cos(view.lat * RAD))
      const dLon = (-dx / radius) * DEG * lonScale
      const dLat = (dy / radius) * DEG
      view.lon = wrapLon(view.lon + dLon)
      view.lat = clamp(view.lat + dLat, -70, 70)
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
        spin = { lon: spin.lon * holdDecay, lat: spin.lat * holdDecay }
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
        last = performance.now()
        if (!raf) raf = requestAnimationFrame(tick)
      } else if (!inView && raf) {
        cancelAnimationFrame(raf)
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
      cachedGrad = null
      if (view.size) draw(performance.now())
      // A palette blend is drawn frame by frame (`tick`).
      wake()
    })
    reduced.addEventListener("change", wake)
    resize()
    raf = requestAnimationFrame(tick)

    return () => {
      savedView = view.fleet ? { lon: view.lon, lat: view.lat, fleet: view.fleet } : savedView
      registerGlobeSync(null)
      wakeRef.current = null
      reduced.removeEventListener("change", wake)
      removeEventListener("scroll", clearOrigin, { capture: true })
      removeEventListener("resize", resize)
      cancelAnimationFrame(raf)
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
    // Smaller on a phone, where at full size it would be a screen of its own
    // between the summary and the nodes. A press on the globe turns it or picks
    // a country; it is not a throw of food into the pond behind.
    <div
      data-pond-ignore=""
      data-sky-ignore=""
      // The same box as Regions.tsx's stand-in (GLOBE_BOX), so nothing moves as it loads.
      className="relative mx-auto aspect-square w-full max-w-[9.5rem] sm:max-w-[17rem] lg:max-w-[19rem]"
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
