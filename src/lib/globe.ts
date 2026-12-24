/** Mathematical helpers and pure rotation/region primitives for the 3D globe, and the land on it. */

import { LAND_COARSE, LAND_FINE } from "./land.ts"

export interface RegionMarker {
  lon: number
  lat: number
  count: number
}

export interface Region {
  lon: number
  lat: number
  count: number
}

export interface SpringState {
  value: number
  velocity: number
}

const RAD = Math.PI / 180
const DEG = 180 / Math.PI

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v))
}

/** Wrap any longitude in degrees into the half-open interval `[-180, 180)`. */
export function wrapLon(lon: number): number {
  if (!Number.isFinite(lon)) return 0
  const wrapped = ((((lon + 180) % 360) + 360) % 360) - 180
  return wrapped === 0 ? 0 : wrapped
}

/**
 * Signed shortest angular distance in degrees from `from` to `to`, within
 * `[-180, 180)`. Positive means turning east (`+lon`), negative means west.
 */
export function shortestArc(from: number, to: number): number {
  return wrapLon(to - from)
}

/**
 * Advance a critically damped harmonic spring (`zeta = 1`) over `dt` seconds
 * using its exact analytical solution. Frame-rate independent, `C1` smooth
 * across target switches (no initial acceleration snap), and overshoot-free
 * when starting from rest (`velocity = 0`).
 */
export function springStep(
  value: number,
  velocity: number,
  target: number,
  omega: number,
  dt: number,
  angular = false,
): SpringState {
  if (dt <= 0 || omega <= 0) {
    return { value: angular ? wrapLon(value) : value, velocity }
  }
  const x0 = angular ? -shortestArc(value, target) : value - target
  const delta = velocity + omega * x0
  const decay = Math.exp(-omega * dt)
  const x1 = (x0 + delta * dt) * decay
  const v1 = (velocity - omega * delta * dt) * decay
  const next = target + x1
  return {
    value: angular ? wrapLon(next) : next,
    velocity: v1,
  }
}

/**
 * Cluster fleet markers by longitudinal proximity (splitting gaps wider than
 * `60 deg` round the globe without splitting across the antimeridian), then
 * order regions monotonically eastward starting from the largest cluster.
 */
export function regionsOf(markers: readonly RegionMarker[]): Region[] {
  if (markers.length === 0) return []
  const sorted = markers
    .map((m) => ({ lon: wrapLon(m.lon), lat: m.lat, count: Math.max(0, m.count) }))
    .sort((a, b) => a.lon - b.lon)

  // Start after the widest gap so a cluster straddling ±180° stays intact.
  let widest = -1
  let at = 0
  for (let i = 0; i < sorted.length; i++) {
    const next = sorted[(i + 1) % sorted.length]
    const gap =
      sorted.length === 1
        ? 360
        : (((next.lon - sorted[i].lon) % 360) + 360) % 360
    if (gap > widest) {
      widest = gap
      at = (i + 1) % sorted.length
    }
  }

  const ring = [...sorted.slice(at), ...sorted.slice(0, at)]
  const groups: (typeof sorted)[] = [[ring[0]]]
  for (let i = 1; i < ring.length; i++) {
    const gap = (((ring[i].lon - ring[i - 1].lon) % 360) + 360) % 360
    if (gap > 60) groups.push([ring[i]])
    else groups[groups.length - 1].push(ring[i])
  }

  const regions: Region[] = groups.map((g) => {
    let sx = 0
    let sy = 0
    let lat = 0
    let n = 0
    for (const m of g) {
      const w = m.count > 0 ? m.count : 1
      sx += Math.cos(m.lon * RAD) * w
      sy += Math.sin(m.lon * RAD) * w
      lat += m.lat * w
      n += w
    }
    const totalCount = g.reduce((sum, m) => sum + m.count, 0)
    return {
      lon: wrapLon(Math.atan2(sy, sx) * DEG),
      lat: clamp(lat / n, -25, 35),
      count: totalCount,
    }
  })

  if (regions.length <= 1) return regions

  // Anchor at the largest cluster so initial focus faces where most nodes live,
  // then advance monotonically eastward round the world without reversing.
  let anchorIdx = 0
  for (let i = 1; i < regions.length; i++) {
    if (regions[i].count > regions[anchorIdx].count) anchorIdx = i
  }
  const anchorLon = regions[anchorIdx].lon
  return regions.sort((a, b) => {
    const oa = (((a.lon - anchorLon) % 360) + 360) % 360
    const ob = (((b.lon - anchorLon) % 360) + 360) % 360
    return oa - ob
  })
}

/** Degrees a second over the nodes, and over a hemisphere without any. */
const LINGER = 8
const HURRY = 20

/**
 * How fast an idle globe turns at `lon`, in degrees a second: slowly while it
 * faces the nodes, briskly across an empty ocean. At one speed throughout, a
 * page opened on Asia was looking at the bare Pacific five seconds later.
 */
export function cruiseSpeed(regions: readonly Region[], lon: number): number {
  const facing = (at: number) =>
    regions.reduce((sum, r) => sum + Math.max(1, r.count) * Math.max(0, Math.cos(shortestArc(at, r.lon) * RAD)) ** 2, 0)
  // Against the best view there is, so a fleet spread round the world has its slow stretches too.
  const best = regions.reduce((most, r) => Math.max(most, facing(r.lon)), 0)
  return best > 0 ? HURRY - (HURRY - LINGER) * Math.min(1, facing(lon) / best) : (LINGER + HURRY) / 2
}

/**
 * Dots spread evenly over the unit sphere, about `spacing` degrees apart, as x,
 * y (north), z triples: a golden-angle spiral from pole to pole. Rows of
 * latitude, however evenly filled, close up into rings towards the rim of the
 * disc; here no two dots share a latitude, and the eye finds no line to follow.
 */
export function lattice(spacing: number): Float64Array {
  const n = Math.round(4 * Math.PI * DEG * DEG / (spacing * spacing))
  const out = new Float64Array(n * 3)
  const turn = Math.PI * (3 - Math.sqrt(5))
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * i + 1) / n
    const r = Math.sqrt(1 - y * y)
    out[i * 3] = r * Math.sin(i * turn)
    out[i * 3 + 1] = y
    out[i * 3 + 2] = r * Math.cos(i * turn)
  }
  return out
}

/**
 * Degrees between neighbouring dots of land: on a globe wide enough to show the
 * islands, and on a phone's, where as many would run together.
 */
export const FINE = 1.7
export const COARSE = 2.3

const drawn = new Map<number, Float32Array>()

/**
 * The land as dots on the sphere, unit vectors in the Earth's own frame: the
 * dots of the lattice that stand on land, short of the poles. Unpacked on first
 * use, as the page may never draw a globe.
 */
export function landDots(spacing: typeof FINE | typeof COARSE): Float32Array {
  const have = drawn.get(spacing)
  if (have) return have
  const bits = Uint8Array.from(atob(spacing === FINE ? LAND_FINE : LAND_COARSE), (c) => c.charCodeAt(0))
  const all = lattice(spacing)
  const top = Math.sin(82 * RAD)
  const out: number[] = []
  for (let i = 0; i < all.length / 3; i++) {
    if ((bits[i >> 3] >> (7 - (i & 7))) & 1 && Math.abs(all[i * 3 + 1]) <= top) out.push(all[i * 3], all[i * 3 + 1], all[i * 3 + 2])
  }
  const dots = new Float32Array(out)
  drawn.set(spacing, dots)
  return dots
}

/** How far from a group of nodes the first view may stand, in degrees. */
const LEAN = 16

/**
 * The longitude to first face a group of nodes from: theirs, moved up to
 * `LEAN` degrees to where the most land is in view. Straight at a fleet in East
 * Asia, half the disc was bare Pacific.
 */
export function poseLon(region: Region): number {
  const dots = landDots(COARSE)
  const y = Math.sin(region.lat * RAD), r = Math.cos(region.lat * RAD)
  let best = region.lon
  let most = -1
  for (let k = 0; k <= LEAN; k += 2) {
    for (const lean of k ? [-k, k] : [0]) {
      const x = r * Math.sin((region.lon + lean) * RAD), z = r * Math.cos((region.lon + lean) * RAD)
      let land = 0
      for (let i = 0; i < dots.length; i += 3) land += Math.max(0, x * dots[i] + y * dots[i + 1] + z * dots[i + 2])
      if (land > most) {
        most = land
        best = region.lon + lean
      }
    }
  }
  return wrapLon(best)
}

export interface View {
  lat: number
  lon: number
}

/** A point of the disc, from its centre in radii: x right, y up. */
export interface Spot {
  x: number
  y: number
}

/** How far from the centre a drag holds on exactly, in radii, and the ball's height there. */
const HOLD = 0.85
const HELD = Math.sqrt(1 - HOLD * HOLD)

/** The furthest the view tilts north or south. */
export const TILT = 70

/**
 * The view after a drag from one point of the disc to another: the place on the
 * Earth that was under the first is then under the second. By the pointer's
 * travel alone, as if the ball were a cylinder, a place off the centre slipped
 * out from under it. Near the edge of the disc, where the surface turns away
 * and a pixel is ever more degrees, a gentler slope takes over from the ball's
 * own, so a drag that runs off the globe goes on turning it; and next to a pole,
 * where a place may be a long way round, a step is held to a few times the
 * pointer's travel.
 */
export function grab(view: View, from: Spot, to: Spot): View {
  const travel = Math.hypot(to.x - from.x, to.y - from.y) * DEG
  if (!(travel > 0)) return { lat: view.lat, lon: view.lon }
  const lift = (p: Spot) => {
    const d = Math.hypot(p.x, p.y)
    const z = d < HOLD ? Math.sqrt(1 - d * d) : (HOLD * HELD) / d
    const n = Math.hypot(d, z)
    return { x: p.x / n, y: p.y / n, z: z / n }
  }
  const a = lift(from), b = lift(to)
  const s = Math.sin(view.lat * RAD), c = Math.cos(view.lat * RAD)
  // The place taken hold of: its height above the equator, and how far east of the view it is.
  const height = a.y * c + a.z * s
  const east = Math.atan2(a.x, a.z * c - a.y * s)
  // The tilt that puts that height at b. Two do, or none next to a pole; the nearer, or the nearest to one.
  const lean = Math.atan2(b.y, b.z)
  const reach = Math.asin(clamp(height / Math.hypot(b.y, b.z), -1, 1))
  const tilts = [reach - lean, Math.PI - reach - lean].map((t) => shortestArc(view.lat, t * DEG))
  const most = travel * 3
  const dLat = clamp(Math.abs(tilts[0]) <= Math.abs(tilts[1]) ? tilts[0] : tilts[1], -most, most)
  const lat = clamp(view.lat + dLat, -TILT, TILT)
  const at = Math.atan2(b.x, b.z * Math.cos(lat * RAD) - b.y * Math.sin(lat * RAD))
  return { lat, lon: wrapLon(view.lon + clamp(shortestArc(at * DEG, east * DEG), -most, most)) }
}

/** How solid a marker is at depth `z` (1 at the centre of the disc, 0 at its edge): it comes in from nothing. */
export function limb(z: number): number {
  const t = clamp(z / 0.3, 0, 1)
  return t * t * (3 - 2 * t)
}

export type Side = "right" | "left" | "above" | "below"

/** A marker on the disc, in pixels. `reach` is what its count has to clear: the bead, or the ring round a picked one. */
export interface Bead {
  code: string
  count: number
  x: number
  y: number
  reach: number
}

export interface Count {
  code: string
  side: Side
  /** Its left edge and its middle line. */
  x: number
  y: number
  width: number
}

/** Where a marker's count goes on one side of it: its left edge, its middle line and its width. */
export function countSpot(m: Bead, side: Side, px: number): { x: number; y: number; width: number } {
  // Geist Mono, like most monospaced faces, sets a figure in 0.6 em.
  const width = String(m.count).length * px * 0.6
  const gap = m.reach + 2
  return {
    x: side === "right" ? m.x + gap : side === "left" ? m.x - gap - width : m.x - width / 2,
    y: side === "above" ? m.y - gap - px / 2 : side === "below" ? m.y + gap + px / 2 : m.y,
    width,
  }
}

/**
 * Where to write how many nodes each marker stands for, for those with more
 * than one. Neighbouring countries (Hong Kong, Taiwan, Japan) sit a few pixels
 * apart, and their counts used to print over each other as "2", "3." and "3".
 * Each count, the largest first, takes the first place clear of the beads and of
 * the counts already set, and nearer its own bead than any other. Failing all
 * four it is left out: the chips below the globe and its hover label still give it.
 *
 * It keeps to the side it had (`before`) for as long as that is clear, rather
 * than jump across as its bead passes the middle; without one, the side facing
 * away from the centre first, so that near the rim it reads outward.
 */
export function placeCounts(beads: readonly Bead[], px: number, cx: number, cy: number, before: ReadonlyMap<string, Side>): Count[] {
  type Box = { l: number; t: number; r: number; b: number }
  const taken: Box[] = beads.map((m) => ({ l: m.x - m.reach, t: m.y - m.reach, r: m.x + m.reach, b: m.y + m.reach }))
  const out: Count[] = []
  for (const m of beads.filter((b) => b.count > 1).sort((a, b) => b.count - a.count)) {
    const sides: Side[] = [...(m.x >= cx ? ["right", "left"] as const : ["left", "right"] as const), ...(m.y >= cy ? ["below", "above"] as const : ["above", "below"] as const)]
    const had = before.get(m.code)
    for (const side of had ? [had, ...sides.filter((s) => s !== had)] : sides) {
      const { x, y, width } = countSpot(m, side, px)
      const box = { l: x - 1, t: y - px / 2, r: x + width + 1, b: y + px / 2 }
      if (taken.some((b) => box.r > b.l && box.l < b.r && box.b > b.t && box.t < b.b)) continue
      // Nearer its own bead than any other, or it reads as a neighbour's.
      const own = Math.hypot(x + width / 2 - m.x, y - m.y)
      if (beads.some((o) => o !== m && Math.hypot(x + width / 2 - o.x, y - o.y) <= own)) continue
      taken.push(box)
      out.push({ code: m.code, side, x, y, width })
      break
    }
  }
  return out
}

/**
 * Smooth continuous target latitude for a globe facing `lon`: leans gently
 * towards whichever regional clusters lie on the front hemisphere while keeping
 * a baseline weight so cross-ocean transitions remain C-infinity smooth.
 */
export function cruiseLat(regions: readonly Region[], lon: number): number {
  if (regions.length === 0) return 20
  if (regions.length === 1) return regions[0].lat
  let sum = 0
  let weight = 0
  for (const r of regions) {
    const front = Math.max(0, Math.cos(shortestArc(lon, r.lon) * RAD))
    const w = (0.08 + front * front) * Math.max(1, r.count)
    sum += r.lat * w
    weight += w
  }
  return weight > 0 ? clamp(sum / weight, -25, 35) : regions[0].lat
}
