import { cruiseLat, cruiseSpeed, isLand, landDots, lattice, regionsOf, shortestArc, springStep, wrapLon } from "./globe.ts"

let failed = 0
function eq(got: unknown, want: unknown, what: string) {
  const [a, b] = [JSON.stringify(got), JSON.stringify(want)]
  if (a !== b) {
    failed++
    console.error(`✗ ${what}\n    得到 ${a}\n    期望 ${b}`)
  }
}

function ok(cond: boolean, what: string) {
  if (!cond) {
    failed++
    console.error(`✗ ${what}`)
  }
}

function near(got: number, want: number, eps: number, what: string) {
  if (!Number.isFinite(got) || Math.abs(got - want) > eps) {
    failed++
    console.error(`✗ ${what}\n    得到 ${got}\n    期望 ${want} (±${eps})`)
  }
}

// wrapLon keeps values strictly in [-180, 180) and guards non-finite inputs.
eq(wrapLon(0), 0, "wrapLon(0)")
eq(wrapLon(-180), -180, "wrapLon(-180) stays -180")
eq(wrapLon(180), -180, "wrapLon(180) wraps to -180")
eq(wrapLon(540), -180, "wrapLon(540) wraps to -180")
eq(wrapLon(-181), 179, "wrapLon(-181) wraps to 179")
eq(wrapLon(181), -179, "wrapLon(181) wraps to -179")
eq(wrapLon(Number.NaN), 0, "wrapLon(NaN) returns 0")

// shortestArc takes the shorter route around the globe, including across ±180°.
eq(shortestArc(170, -170), 20, "eastward across antimeridian is +20")
eq(shortestArc(-170, 170), -20, "westward across antimeridian is -20")
eq(shortestArc(-90, 170), -100, "westward via antimeridian (-90 -> 170)")
eq(shortestArc(10, 90), 80, "direct eastward arc")

// springStep is analytically frame-rate invariant across 60Hz, 120Hz and 240Hz.
function integrate(steps: number, totalTime: number) {
  let state = { value: 170, velocity: -8 }
  const dt = totalTime / steps
  for (let i = 0; i < steps; i++) {
    state = springStep(state.value, state.velocity, -170, 4.2, dt, true)
  }
  return state
}
const s60 = integrate(60, 0.75)
const s120 = integrate(120, 0.75)
const s240 = integrate(240, 0.75)
near(shortestArc(s60.value, s120.value), 0, 1e-9, "60Hz vs 120Hz angular position")
near(s60.velocity, s120.velocity, 1e-9, "60Hz vs 120Hz velocity")
near(shortestArc(s60.value, s240.value), 0, 1e-9, "60Hz vs 240Hz angular position")
near(s60.velocity, s240.velocity, 1e-9, "60Hz vs 240Hz velocity")

// Starting from rest produces smooth ease-in (quadratic displacement ~ dt^2) and zero overshoot.
let ease = { value: 0, velocity: 0 }
const first = springStep(ease.value, ease.velocity, 45, 4, 1 / 60, false)
ok(first.value > 0 && first.value < 0.25, "ease-in moves gently on frame 1 instead of snapping")
ok(first.velocity > 0 && first.velocity < 15, "velocity ramps smoothly from zero instead of jumping to omega*dist")
for (let i = 0; i < 300; i++) {
  ease = springStep(ease.value, ease.velocity, 45, 4, 1 / 60, false)
  ok(ease.value <= 45 + 1e-9, `no overshoot at step ${i}: ${ease.value}`)
}
near(ease.value, 45, 1e-3, "spring settles accurately at target")
near(ease.velocity, 0, 1e-3, "spring velocity settles at zero")

// regionsOf collapses antimeridian neighbors and orders tour monotonically eastward from biggest cluster.
eq(regionsOf([]), [], "empty markers")

const dateline = regionsOf([
  { lon: 176, lat: 10, count: 2 },
  { lon: -176, lat: 10, count: 2 },
])
eq(dateline.length, 1, "antimeridian pair stays one cluster")
near(Math.abs(dateline[0].lon), 180, 1e-9, "antimeridian midpoint at ±180")

const fleet = regionsOf([
  { lon: 10, lat: 50, count: 4 }, // Europe
  { lon: 115, lat: 35, count: 10 }, // Asia (largest)
  { lon: -95, lat: 38, count: 6 }, // North America
  { lon: 150, lat: -30, count: 2 }, // Oceania (within 60° of Asia? 35° away -> clustered with Asia)
])
// Asia+Oceania grouped together (~120°E, count 12), America (~-95°W), Europe (~10°E).
eq(fleet.length, 3, "three major global clusters")
eq(fleet[0].count, 12, "largest cluster is anchor at index 0")
const leg1 = (((fleet[1].lon - fleet[0].lon) % 360) + 360) % 360
const leg2 = (((fleet[2].lon - fleet[1].lon) % 360) + 360) % 360
const leg3 = (((fleet[0].lon - fleet[2].lon) % 360) + 360) % 360
ok(leg1 > 0 && leg2 > 0 && leg3 > 0, "tour advances steadily eastward")
near(leg1 + leg2 + leg3, 360, 1e-6, "full tour sums to 360° eastward")

// cruiseLat returns defaults safely, leans towards facing clusters, and stays continuous at ±180°.
eq(cruiseLat([], 0), 20, "cruiseLat empty falls back to 20")
eq(cruiseLat([{ lon: 100, lat: 28, count: 5 }], -60), 28, "cruiseLat single region returns its lat")
const northSouth = [
  { lon: 0, lat: 35, count: 6 },
  { lon: 180, lat: -25, count: 6 },
]
ok(cruiseLat(northSouth, 0) > 25, "facing northern cluster tilts north")
ok(cruiseLat(northSouth, 180) < -15, "facing southern cluster tilts south")
ok(
  Math.abs(cruiseLat(northSouth, 179.9) - cruiseLat(northSouth, -179.9)) < 0.01,
  "cruiseLat is smooth across antimeridian",
)

// cruiseSpeed lingers over the nodes, hurries across an empty hemisphere, and never stops or jumps.
const asia = [{ lon: 105, lat: 30, count: 14 }]
ok(cruiseSpeed(asia, 105) <= 9, "cruiseSpeed lingers facing the nodes")
ok(cruiseSpeed(asia, -75) >= 18, "cruiseSpeed hurries over the far side")
ok(cruiseSpeed([], 0) >= 8, "cruiseSpeed without nodes still turns")
const spread = [{ lon: 105, lat: 30, count: 14 }, { lon: -100, lat: 38, count: 8 }, { lon: 8, lat: 50, count: 8 }]
let laps = 0
for (let lon = -180; lon < 180; lon++) {
  const v = cruiseSpeed(spread, lon)
  laps += 1 / v
  ok(v >= 7 && v <= 22, `cruiseSpeed in range at ${lon}`)
  ok(Math.abs(v - cruiseSpeed(spread, lon + 1)) < 0.6, `cruiseSpeed smooth at ${lon}`)
}
ok(laps < 45, "a whole turn stays under 45 s")

// The lattice: unit vectors, as many as the spacing asks for, evenly apart, and in no rows of latitude.
const GAP = 4
const mesh = lattice(GAP)
const total = mesh.length / 3
ok(Math.abs(total / (41253 / GAP ** 2) - 1) < 0.02, "lattice holds a dot a cell")
let least = Infinity
let most = 0
const heights = new Set<string>()
for (let i = 0; i < total; i++) {
  const [x, y, z] = [mesh[i * 3], mesh[i * 3 + 1], mesh[i * 3 + 2]]
  if (Math.abs(Math.hypot(x, y, z) - 1) > 1e-6) ok(false, "lattice dots lie on the sphere")
  heights.add(y.toFixed(5))
  let best = -1
  for (let j = 0; j < total; j++) {
    if (j !== i) best = Math.max(best, x * mesh[j * 3] + y * mesh[j * 3 + 1] + z * mesh[j * 3 + 2])
  }
  const near = (Math.acos(Math.min(1, best)) * 180) / Math.PI
  least = Math.min(least, near)
  most = Math.max(most, near)
}
ok(least > GAP * 0.7, `lattice dots never crowd (${least.toFixed(2)})`)
ok(most < GAP * 1.15, `lattice leaves no holes (${most.toFixed(2)})`)
ok(heights.size > total * 0.98, "lattice has no rows of latitude")

// The land bitmap. Rings that run over the antimeridian were once filled across
// the whole map: Fiji's drew a line of land round the world, Chukotka's swapped
// land for sea along its rows, and the South Pole was open water.
for (const [what, lat, lon] of [["the Pacific at 16.5°S", -16.5, -130], ["the Atlantic at 16.5°S", -16.5, -20], ["the Bering Sea", 60.5, -179.5], ["the Norwegian Sea", 66.5, 0.5], ["the North Pole", 89.5, 0.5]] as const) {
  ok(!isLand(lat, lon), `${what} is sea`)
}
for (const [what, lat, lon] of [["Brazil at 16.5°S", -16.5, -50], ["Chukotka", 66.5, 179.5], ["Chukotka past 180°", 66.5, -175.5], ["Siberia at 66.5°N", 66.5, 100], ["the South Pole", -89.5, 0.5]] as const) {
  ok(isLand(lat, lon), `${what} is land`)
}
ok(isLand(71.5, 180.5) && isLand(71.5, -179.5), "isLand wraps past 180° (Wrangel Island)")
ok(isLand(71.5, -179.5 - 360) && isLand(71.5, 180.5 + 360), "isLand wraps a whole turn either way")

// The dots drawn are the land's, in the frame the globe projects from: x east, y north, z at longitude 0.
const drawn = landDots()
ok(drawn.length / 3 > 1800 && drawn.length / 3 < 3500, `landDots holds the land (${drawn.length / 3})`)
const closest = (lat: number, lon: number) => {
  const [p, l] = [(lat * Math.PI) / 180, (lon * Math.PI) / 180]
  const [x, y, z] = [Math.cos(p) * Math.sin(l), Math.sin(p), Math.cos(p) * Math.cos(l)]
  let dot = -1
  for (let i = 0; i < drawn.length; i += 3) dot = Math.max(dot, x * drawn[i] + y * drawn[i + 1] + z * drawn[i + 2])
  return (Math.acos(Math.min(1, dot)) * 180) / Math.PI
}
for (const [what, lat, lon] of [["Xi'an", 34, 109], ["Kansas", 38, -98], ["the Sahara", 23, 10], ["the Amazon", -5, -62], ["Alice Springs", -24, 134]] as const) {
  ok(closest(lat, lon) < 2.5, `a dot at ${what} (${closest(lat, lon).toFixed(1)}°)`)
}
let top = 0
for (let i = 1; i < drawn.length; i += 3) top = Math.max(top, Math.abs(drawn[i]))
ok(top <= Math.sin((82.001 * Math.PI) / 180), "no dot crowds the poles")
for (const [what, lat, lon] of [["the South Pacific", -40, -120], ["the North Atlantic", 40, -40], ["the Indian Ocean", -30, 80]] as const) {
  ok(closest(lat, lon) > 10, `no dot in ${what} (${closest(lat, lon).toFixed(1)}°)`)
}

if (failed) {
  console.error(`\n${failed} 项不通过`)
  throw new Error("globe 校验未通过")
}
console.log("globe 校验通过")
