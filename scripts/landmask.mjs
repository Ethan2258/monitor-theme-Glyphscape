// Works out which of the globe's dots stand on land, and writes the answer to
// src/lib/land.ts. Run with `npm run land`; the output is committed, so a build
// needs neither this script nor its two dev dependencies.
//
// The source is world-atlas's land-50m.json: Natural Earth's 1:50m land, which
// is in the public domain. The coast is weighed under each dot here, once, so
// what ships is one bit a dot: a quarter of what a map of one-degree cells
// took, and truer to the coast than looking the dot up in one.
import { readFileSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { feature } from "topojson-client"
import { COARSE, FINE, lattice } from "../src/lib/globe.ts"

const require = createRequire(import.meta.url)
const topology = JSON.parse(readFileSync(require.resolve("world-atlas/land-50m.json"), "utf8"))
const land = feature(topology, topology.objects.land)

// Every polygon: a continent or an island, with the seas it encloses (the
// Caspian) left out by its own inner rings. Lakes count as land in this data.
const polygons = []
const collect = (geometry) => {
  if (geometry.type === "Polygon") polygons.push(geometry.coordinates)
  else if (geometry.type === "MultiPolygon") polygons.push(...geometry.coordinates)
  else if (geometry.type === "GeometryCollection") geometry.geometries.forEach(collect)
}
for (const f of land.type === "FeatureCollection" ? land.features : [land]) collect(f.geometry)

// A tenth of a degree a cell, each holding the number of its polygon, or 0 for
// sea. Column by column, from the north pole, which is sea, southwards. Some
// rings run over the antimeridian (Eurasia, Fiji, and Antarctica, which goes
// round the pole), so each edge is taken the short way round. Filled row by row,
// with those edges stretched back across the map, Fiji's drew a line of land
// right round the world at 16.5 degrees south.
const W = 3600, H = 1800
const cells = new Uint16Array(W * H)
polygons.forEach((rings, id) => {
  const crossings = new Map()
  for (const ring of rings) {
    for (let k = 0; k < ring.length - 1; k++) {
      const [x1, y1] = ring[k], [to, y2] = ring[k + 1]
      const x2 = to - 360 * Math.round((to - x1) / 360)
      const [lo, hi] = x1 < x2 ? [x1, x2] : [x2, x1]
      for (let i = Math.ceil((lo + 180) * (W / 360) - 0.5); ; i++) {
        const at = -180 + (i + 0.5) * (360 / W)
        if (at >= hi) break
        if (at < lo) continue
        const column = ((i % W) + W) % W
        if (!crossings.has(column)) crossings.set(column, [])
        crossings.get(column).push(y1 + ((at - x1) * (y2 - y1)) / (x2 - x1))
      }
    }
  }
  for (const [i, ys] of crossings) {
    ys.sort((a, b) => b - a)
    for (let j = 0, crossed = 0; j < H; j++) {
      const lat = 90 - (j + 0.5) * (180 / H)
      while (crossed < ys.length && ys[crossed] > lat) crossed++
      if (crossed % 2) cells[j * W + i] = id + 1
    }
  }
})
// How large each is, in square degrees.
const area = new Float64Array(polygons.length + 1)
for (let j = 0; j < H; j++) {
  const cell = (180 / H) * (360 / W) * Math.cos((90 - (j + 0.5) * (180 / H)) * (Math.PI / 180))
  for (let i = 0; i < W; i++) area[cells[j * W + i]] += cell
}
const DEG = 180 / Math.PI
const landAt = (x, y, z) => {
  const i = Math.floor((Math.atan2(x, z) * DEG + 180) * (W / 360)) % W
  const j = Math.min(H - 1, Math.floor((90 - Math.asin(Math.min(1, Math.max(-1, y))) * DEG) * (H / 180)))
  return cells[j * W + i]
}

// How much of the ground within half a spacing of a dot each polygon covers, from points spread evenly over it.
const POINTS = 60
const shares = (dots, i, spacing) => {
  const [x, y, z] = [dots[i], dots[i + 1], dots[i + 2]]
  // East and north where the dot stands.
  const r = Math.hypot(x, z)
  const e = [z / r, 0, -x / r], n = [(-x * y) / r, r, (-z * y) / r]
  const by = new Map()
  for (let k = 0; k < POINTS; k++) {
    const d = (Math.sqrt((k + 0.5) / POINTS) * 0.56 * spacing) / DEG, a = k * Math.PI * (3 - Math.sqrt(5))
    const u = Math.cos(a) * d, v = Math.sin(a) * d, m = Math.sqrt(1 - d * d)
    const id = landAt(x * m + e[0] * u + n[0] * v, y * m + n[1] * v, z * m + e[2] * u + n[2] * v)
    if (id) by.set(id, (by.get(id) ?? 0) + 1 / POINTS)
  }
  return by
}

const mask = (spacing) => {
  const dots = lattice(spacing)
  const on = new Set()
  // By polygon, the dots it lies under most of, and those it has a part of.
  const has = new Map(), near = new Map()
  for (let i = 0; i < dots.length / 3; i++) {
    const by = [...shares(dots, i * 3, spacing)].sort((p, q) => q[1] - p[1])
    for (const [id, part] of by) near.set(id, [...(near.get(id) ?? []), [i, part]])
    if (by.reduce((sum, [, part]) => sum + part, 0) < 0.46) continue
    on.add(i)
    has.set(by[0][0], (has.get(by[0][0]) ?? 0) + 1)
  }
  // An island smaller than a few dots can fall between them, no one of them
  // half on it: Taiwan did, and most of Cuba. Each is given the dots its area is worth.
  let added = 0
  for (const [id, list] of near) {
    const due = Math.round(area[id] / spacing ** 2)
    if (due > 12) continue
    const spare = list.filter(([i]) => !on.has(i)).sort((p, q) => q[1] - p[1])
    for (let short = due - (has.get(id) ?? 0); short > 0 && spare.length; short--) {
      on.add(spare.shift()[0])
      added++
    }
  }
  const bits = new Uint8Array(Math.ceil(dots.length / 24))
  for (const i of on) bits[i >> 3] |= 0x80 >> (i & 7)
  console.log(`${spacing}°: ${on.size} of ${dots.length / 3} dots on land, ${added} of them for islands; ${bits.length} bytes`)
  return Buffer.from(bits).toString("base64").match(/.{1,100}/g).map((line) => `  "${line}"`).join(" +\n")
}

writeFileSync(
  new URL("../src/lib/land.ts", import.meta.url),
  `// Generated by scripts/landmask.mjs from Natural Earth 1:50m land (public domain).
// One bit a dot of the globe's two lattices (lib/globe.ts), in their order, the
// first in the high bit: whether it stands on land. Do not edit by hand.
export const LAND_FINE =
${mask(FINE)}
export const LAND_COARSE =
${mask(COARSE)}
`,
)
console.log(`${polygons.length} polygons`)
