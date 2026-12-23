/** Mathematical helpers and pure rotation/region primitives for the 3D globe, and the land on it. */

import { LAND_BITS, LAND_H, LAND_W } from "./land.ts"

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

// One bit a cell, unpacked on first use: the page may never draw a globe.
let land: Uint8Array | null = null

/** Whether the one-degree cell holding (lat, lon) is land. */
export function isLand(lat: number, lon: number): boolean {
  land ??= Uint8Array.from(atob(LAND_BITS), (c) => c.charCodeAt(0))
  const i = Math.floor((wrapLon(lon) + 180) * (LAND_W / 360))
  const j = clamp(Math.floor((90 - lat) * (LAND_H / 180)), 0, LAND_H - 1)
  const k = j * LAND_W + i
  return ((land[k >> 3] >> (7 - (k & 7))) & 1) === 1
}

/** Degrees between neighbouring dots of land. */
export const SPACING = 2.3

// The land as dots on the sphere, unit vectors in the Earth's own frame: the
// dots of the lattice that fall on land, short of the poles.
let dots: Float32Array | null = null
export function landDots(): Float32Array {
  if (dots) return dots
  const out: number[] = []
  const all = lattice(SPACING)
  for (let i = 0; i < all.length; i += 3) {
    const lat = Math.asin(all[i + 1]) * DEG
    if (Math.abs(lat) <= 82 && isLand(lat, Math.atan2(all[i], all[i + 2]) * DEG)) out.push(all[i], all[i + 1], all[i + 2])
  }
  return (dots = new Float32Array(out))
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
