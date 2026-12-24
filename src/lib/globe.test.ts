import {
  COARSE, cruiseLat, cruiseSpeed, FINE, giveBack, grab, landDots, lattice, limb, placeCounts, poseLon, regionsOf, shortestArc, type Bead, type Side, springStep, type View, wrapLon,
} from "./globe.ts"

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

// The dots drawn are the land's, in the frame the globe projects from: x east, y north, z at longitude 0.
const unit = (lat: number, lon: number) => {
  const [p, l] = [(lat * Math.PI) / 180, (lon * Math.PI) / 180]
  return [Math.cos(p) * Math.sin(l), Math.sin(p), Math.cos(p) * Math.cos(l)] as const
}
const closest = (drawn: Float32Array, lat: number, lon: number) => {
  const [x, y, z] = unit(lat, lon)
  let dot = -1
  for (let i = 0; i < drawn.length; i += 3) dot = Math.max(dot, x * drawn[i] + y * drawn[i + 1] + z * drawn[i + 2])
  return (Math.acos(Math.min(1, dot)) * 180) / Math.PI
}
for (const spacing of [FINE, COARSE] as const) {
  const drawn = landDots(spacing)
  const share = drawn.length / lattice(spacing).length
  ok(share > 0.27 && share < 0.33, `${spacing}°：陆地占全球的份额 (${share.toFixed(3)})`)
  for (const [what, lat, lon] of [["Xi'an", 34, 109], ["Kansas", 38, -98], ["the Sahara", 23, 10], ["the Amazon", -5, -62], ["Alice Springs", -24, 134], ["Brazil at 16.5°S", -16.5, -50], ["Chukotka", 66.5, 179], ["Chukotka past 180°", 66.5, -175], ["Siberia at 66.5°N", 66.5, 100], ["Antarctica", -78, 30]] as const) {
    const d = closest(drawn, lat, lon)
    ok(d < spacing, `${spacing}°：${what} 有点 (${d.toFixed(1)}°)`)
  }
  // Rings that run over the antimeridian were once filled across the whole map:
  // Fiji's drew a line of land round the world at 16.5°S.
  for (const [what, lat, lon] of [["the South Pacific", -40, -120], ["the North Atlantic", 40, -40], ["the Indian Ocean", -30, 80], ["the Pacific at 16.5°S", -16.5, -130], ["the Atlantic at 16.5°S", -16.5, -20], ["the Bering Sea", 58, -178], ["the Norwegian Sea", 67, 0.5], ["the North Pole", 89.5, 0.5], ["the Sea of Japan", 40, 134.6], ["Hudson Bay", 59, -86], ["the Gulf of Mexico", 25, -90], ["the Bay of Bengal", 14, 88]] as const) {
    const d = closest(drawn, lat, lon)
    ok(d > spacing, `${spacing}°：${what} 没有点 (${d.toFixed(1)}°)`)
  }
  let top = 0
  for (let i = 1; i < drawn.length; i += 3) top = Math.max(top, Math.abs(drawn[i]))
  ok(top <= Math.sin((82.001 * Math.PI) / 180), "no dot crowds the poles")
}
// 1.2° off the Crimea, so only the finer dots can be asked to keep clear of it.
ok(closest(landDots(FINE), 43.2, 34.5) > FINE, "黑海没有点")
// The islands a reader looks for, on a globe large enough to show them.
for (const [what, lat, lon] of [["台湾", 23.7, 121], ["大不列颠", 53, -1.5], ["爱尔兰", 53.3, -8], ["本州", 36.5, 138], ["北海道", 43.4, 142.8], ["新西兰南岛", -43.8, 171], ["新西兰北岛", -38.7, 176], ["吕宋", 16.5, 121], ["爪哇", -7.3, 110], ["古巴", 21.8, -78.5], ["斯里兰卡", 7.6, 80.7], ["冰岛", 65, -18.5]] as const) {
  const d = closest(landDots(FINE), lat, lon)
  ok(d < 1.5, `${what} 有点 (${d.toFixed(1)}°)`)
}

// A drag holds on to the place it took: that place, wherever on the middle of
// the disc it was taken, is under the pointer after the move.
const seen = (lat: number, lon: number, view: { lat: number; lon: number }) => {
  const [x0, y0, z0] = unit(lat, lon - view.lon)
  const v = (view.lat * Math.PI) / 180
  return { x: x0, y: y0 * Math.cos(v) - z0 * Math.sin(v), z: y0 * Math.sin(v) + z0 * Math.cos(v) }
}
const under = (x: number, y: number, view: { lat: number; lon: number }) => {
  const z = Math.sqrt(1 - x * x - y * y), v = (view.lat * Math.PI) / 180
  const y0 = y * Math.cos(v) + z * Math.sin(v), z1 = z * Math.cos(v) - y * Math.sin(v)
  return { lat: (Math.asin(y0) * 180) / Math.PI, lon: wrapLon(view.lon + (Math.atan2(x, z1) * 180) / Math.PI) }
}
for (const view of [{ lat: 20, lon: 105 }, { lat: -20, lon: 179 }, { lat: 0, lon: -100 }]) {
  for (const [from, to] of [[[0, 0], [0.02, 0]], [[0.5, 0.2], [0.52, 0.19]], [[-0.45, -0.4], [-0.43, -0.42]], [[0.3, -0.5], [0.28, -0.47]], [[-0.6, 0.1], [-0.58, 0.12]]] as const) {
    const place = under(from[0], from[1], view)
    const after = grab(view, { x: from[0], y: from[1] }, { x: to[0], y: to[1] })
    const p = seen(place.lat, place.lon, after)
    ok(p.z > 0 && Math.hypot(p.x - to[0], p.y - to[1]) < 1e-6, `抓住的地方跟着指针 ${JSON.stringify([view, from, to, p])}`)
  }
}
eq(grab({ lat: 20, lon: 105 }, { x: 0.3, y: 0.3 }, { x: 0.3, y: 0.3 }), { lat: 20, lon: 105 }, "指针不动，球不动")
// Off the disc and next to a pole it still turns, by no more than a few times the pointer's own travel.
for (const view of [{ lat: 20, lon: 0 }, { lat: 69, lon: 0 }, { lat: -69, lon: 0 }]) {
  for (let x = -1.6; x <= 1.6; x += 0.1) for (let y = -1.6; y <= 1.6; y += 0.1) {
    const after = grab(view, { x, y }, { x: x + 0.03, y: y + 0.01 })
    ok(Number.isFinite(after.lon) && Math.abs(after.lat) <= 70, "拖动的结果有限，纬度不出 ±70")
    ok(Math.abs(shortestArc(view.lon, after.lon)) <= 8 && Math.abs(after.lat - view.lat) <= 8, `一小步转不了多远 ${JSON.stringify([view, x.toFixed(1), y.toFixed(1), after])}`)
  }
}
// A long level drag, from the middle to well off the globe: it turns the globe
// all the way and hardly tilts it, and drawn back again leaves it as it was.
for (const lat of [0, 22, 35, 50, -25]) {
  let view = { lat, lon: 0 }
  let tilt = 0
  const [steps, end] = [150, 1.5]
  for (let i = 0; i < steps; i++) {
    const after = grab(view, { x: (i / steps) * end, y: 0 }, { x: ((i + 1) / steps) * end, y: 0 })
    ok(shortestArc(view.lon, after.lon) < -0.3, `平拖一路都在转 (${lat}°，${((i / steps) * end).toFixed(2)})`)
    view = after
    tilt = Math.max(tilt, Math.abs(view.lat - lat))
  }
  ok(tilt <= 10, `平拖不把球翻向极点 (${lat}° 时俯仰变了 ${tilt.toFixed(1)}°)`)
  ok(shortestArc(0, view.lon) < -75, `平拖到球外转过大半面 (${view.lon.toFixed(0)}°)`)
  for (let i = steps; i > 0; i--) view = grab(view, { x: (i / steps) * end, y: 0 }, { x: ((i - 1) / steps) * end, y: 0 })
  ok(Math.abs(view.lat - lat) < 1 && Math.abs(shortestArc(0, view.lon)) < 2, `拖出去再拖回来回到原处 ${JSON.stringify(view)}`)
}
// The tilt a level drag borrows to keep its hold is not the reader's: however
// often it is drawn, let go of or drawn back and forth, at any rate of events, it
// stays within the same few degrees, puts no tilt into the flick, and goes back
// once let go.
const trace = (view: View, path: (t: number) => { x: number; y: number }, n: number) => {
  for (let i = 0; i < n; i++) view = grab(view, path(i / n), path((i + 1) / n))
  return view
}
const draw = (view: View, from: number, to: number, step: number) =>
  trace(view, (t) => ({ x: from + (to - from) * t, y: 0 }), Math.max(1, Math.round(Math.abs(to - from) / step)))
const own = (view: View) => view.own ?? view.lat
for (const lat of [22, 35, 50, 66, -40]) for (const step of [0.01, 0.05, 0.2, 0.6]) {
  let view: View = { lat, lon: 0 }
  for (let k = 0; k < 6; k++) {
    view = draw(view, 0, 0.8, step)
    ok(Math.abs(view.lat - lat) <= 10 + 1e-6, `同方向反复平拖不累积 (${lat}°，步长 ${step}，第 ${k + 1} 次 ${view.lat.toFixed(1)}°)`)
  }
  for (let k = 0; k < 5; k++) view = draw(draw(view, -0.8, 0.8, step), 0.8, -0.8, step)
  ok(Math.abs(view.lat - lat) <= 10 + 1e-6, `来回平拖不累积 (${lat}°，步长 ${step}，${view.lat.toFixed(1)}°)`)
  ok(Math.abs(own(view) - lat) < 1e-6, `平拖不改自己的俯仰，惯性里也就没有 (${lat}°，${own(view).toFixed(3)}°)`)
  let before = Math.abs(view.lat - lat)
  for (let t = 0; t < 1; t += 1 / 60) {
    view = giveBack(view, 1 / 60)
    ok(Math.abs(view.lat - lat) <= before + 1e-9 && before - Math.abs(view.lat - lat) < 1.5, "松手后平滑还回去")
    before = Math.abs(view.lat - lat)
  }
  ok(!view.lent && Math.abs(view.lat - lat) < 1e-6, `一秒内还清 (${lat}°，剩 ${(view.lat - lat).toFixed(3)}°)`)
}
// Nor does any other path that ends at the height it began: circles beside the
// middle, arcs drawn over and over, through the middle or off the edge. A place
// off the middle takes more tilt for the same way up, and that too is lent.
for (const lat of [-30, 0, 30, 40]) for (const [x, r] of [[0.4, 0.3], [-0.4, 0.3], [0.3, 0.3], [0.6, 0.1], [0.5, 0.45], [0.9, 0.3]]) for (const way of [1, -1]) {
  const view = trace({ lat, lon: 0 }, (t) => ({ x: x + r * Math.cos(way * t * 10 * Math.PI), y: r * Math.sin(way * t * 10 * Math.PI) }), 400)
  ok(Math.abs(own(view) - lat) < 1e-6 && Math.abs(view.lat - lat) <= 10 + 1e-6, `画五圈不累积 (${lat}°，圆心 ${x}，半径 ${r}：${view.lat.toFixed(1)}°，自己的 ${own(view).toFixed(1)}°)`)
}
for (const lat of [-30, 0, 30]) {
  let view: View = { lat, lon: 0 }
  for (let k = 0; k < 6; k++) view = giveBack(trace(view, (t) => ({ x: -0.6 + 1.2 * t, y: 0.15 * Math.sin(t * Math.PI) }), 40), 2)
  ok(Math.abs(view.lat - lat) < 1e-6, `弧线平拖不累积 (${lat}°，${view.lat.toFixed(1)}°)`)
}
// Up against the limit of the tilt too, it comes back to about where it was.
for (const lat of [62, 66, 70, -66]) {
  const view = draw(draw({ lat, lon: 0 }, 0, 0.8, 0.01), 0.8, 0, 0.01)
  ok(Math.abs(view.lat - lat) < 4 && Math.abs(view.lat) <= 70, `在俯仰的极限旁拖出去再拖回来 (${lat}°，${view.lat.toFixed(1)}°)`)
  const back = giveBack(view, 0.1)
  ok(Math.abs(back.lat) <= 70 && Math.abs(own(back)) <= 70, "还回去时也不出极限")
}
// What is lent fades with the hold on the way over the edge: from 0.84 to 0.88 of
// the radius the hold is 0.79 to 0.55, and so is the share of the tilt that
// holding on would take.
{
  let whole = 0
  for (let x = 0.84; x < 0.8795; x += 0.001) {
    const z = Math.sqrt(1 - x * x), after = Math.sqrt(1 - (x + 0.001) ** 2)
    whole += (Math.asin((z / after) * Math.sin(5 * Math.PI / 180)) * 180) / Math.PI - 5
  }
  const share = (draw({ lat: 5, lon: 0 }, 0.84, 0.88, 0.001).lat - 5) / whole
  ok(share > 0.6 && share < 0.85, `快到球边时借的俯仰随松手减弱 (${share.toFixed(2)})`)
}
// Drawn on past the limit of the tilt, it turns back as soon as the pointer does.
{
  const far = trace({ lat: 40, lon: 0 }, (t) => ({ x: 0, y: 0.5 - 2 * t }), 100)
  ok(far.lat === 70 && own(far) <= 70, "竖拖不出俯仰的极限")
  ok(trace(far, (t) => ({ x: 0, y: -1.5 + 0.1 * t }), 10).lat < 65, "到了极限再往回拖，马上就转")
}
// Up and down the middle it gives back next to nothing.
{
  const view = trace({ lat: 10, lon: 0 }, (t) => ({ x: 0, y: -0.4 + 0.8 * t }), 40)
  ok(Math.abs(giveBack(view, 2).lat - view.lat) < 0.1, "正中竖拖松手后不回弹")
}
// Straight up beside the globe tilts it, no faster than the pointer goes.
const aside = grab({ lat: 0, lon: 0 }, { x: 1.4, y: 0 }, { x: 1.4, y: -0.1 })
ok(aside.lat < 0 === grab({ lat: 0, lon: 0 }, { x: 0, y: 0 }, { x: 0, y: -0.1 }).lat < 0 && Math.abs(aside.lat) < 7, `球外竖拖只慢慢俯仰 (${aside.lat.toFixed(1)}°)`)
// Any drag at all, a flick right across the disc included, leaves a view to draw,
// and turns it by no more than a few times the pointer's travel.
{
  let wrong = 0
  let seed = 1
  const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let i = 0; i < 20000; i++) {
    const view = { lat: next() * 140 - 70, lon: next() * 360 - 180 }
    const from = { x: next() * 3 - 1.5, y: next() * 3 - 1.5 }, to = { x: next() * 3 - 1.5, y: next() * 3 - 1.5 }
    const after = grab(view, from, to)
    const most = Math.hypot(to.x - from.x, to.y - from.y) * (180 / Math.PI) * 3 + 1e-6
    if (!(Math.abs(after.lat) <= 70 && Math.abs(after.lon) <= 180 && Math.abs(after.lat - view.lat) <= most && Math.abs(shortestArc(view.lon, after.lon)) <= most)) wrong++
  }
  eq(wrong, 0, "任意拖动都得到有效的朝向")
}
// A flick reaches the page as one long step, or a few: it turns the globe as the
// same path drawn slowly would.
{
  let off = 0
  for (const lat of [-40, -20, 0, 20, 40]) for (const [a, b] of [[[-0.8, 0], [0, 0.6]], [[0.8, 0], [0, -0.6]], [[-0.6, 0.4], [0.6, -0.4]], [[0, 0], [0.7, 0.2]], [[0.1, 0.7], [0.7, 0.1]]]) {
    const at = (t: number) => ({ x: a[0] + (b[0] - a[0]) * t, y: a[1] + (b[1] - a[1]) * t })
    const flick = grab({ lat, lon: 0 }, at(0), at(1))
    let slow = { lat, lon: 0 }
    for (let i = 0; i < 200; i++) slow = grab(slow, at(i / 200), at((i + 1) / 200))
    off = Math.max(off, Math.abs(flick.lat - slow.lat), Math.abs(shortestArc(flick.lon, slow.lon)))
  }
  ok(off < 2, `甩一下和慢慢拖同一段路，转到同一处 (最多差 ${off.toFixed(1)}°)`)
}
// It lets go of the ball little by little: no jerk on the way out over the edge.
for (const lat of [0, 22, -35]) {
  let rate: number | null = null
  let jerk = 0
  let view = { lat, lon: 0 }
  for (let y = 0.6; y < 1.3; y += 0.01) {
    const after = grab(view, { x: 0.35, y }, { x: 0.35, y: y + 0.01 })
    const now = after.lat - view.lat
    if (rate !== null && Math.abs(after.lat) < 69) jerk = Math.max(jerk, Math.abs(now - rate))
    rate = now
    view = after
  }
  ok(jerk < 0.1, `竖拖出球边时转速不突变 (${lat}°，每步差 ${jerk.toFixed(2)}°)`)
}
const wide = grab({ lat: 0, lon: 0 }, { x: 1.3, y: 0 }, { x: 1.4, y: 0 })
ok(wide.lon < 0, "拖到球外仍往同一方向转")

// Counts beside the beads. `reach` is what a count has to clear: the bead, or the ring round a picked one.
const PX = 12, C = 150
const bead = (code: string, count: number, x: number, y: number, reach = 5): Bead => ({ code, count, x, y, reach })
const none = new Map<string, Side>()
const sideOf = (list: ReturnType<typeof bead>[], before = none) => placeCounts(list, PX, C, C, before).map((c) => `${c.code}:${c.side}`)
eq(sideOf([bead("US", 8, 200, 150)]), ["US:right"], "圆心右边，台数朝外")
eq(sideOf([bead("US", 8, 100, 150)]), ["US:left"], "圆心左边，台数朝外")
eq(sideOf([bead("US", 8, 145, 150)], new Map([["US", "right"]])), ["US:right"], "转过正中不换边")
eq(sideOf([bead("US", 8, 145, 150), bead("CA", 1, 158, 150)], new Map([["US", "right"]])), ["US:left"], "原来那边挡住了才换")
eq(sideOf([bead("JP", 1, 200, 150)]), [], "只有一台不写")
const crowd = [bead("HK", 3, 140, 118), bead("TW", 3, 150, 115), bead("KR", 2, 156, 98), bead("JP", 12, 168, 104), bead("SG", 3, 128, 150)]
const set = placeCounts(crowd, PX, C, C, none)
ok(set.length >= 3, `挤在一起也写得下几个 (${set.length})`)
for (const c of set) {
  const own = crowd.find((b) => b.code === c.code)!
  const box = { l: c.x, r: c.x + c.width, t: c.y - PX / 2, b: c.y + PX / 2 }
  for (const b of crowd) ok(b.x + b.reach <= box.l || b.x - b.reach >= box.r || b.y + b.reach <= box.t || b.y - b.reach >= box.b, `${c.code} 的台数不压 ${b.code}`)
  for (const o of set) ok(o === c || o.x + o.width <= box.l || o.x >= box.r || Math.abs(o.y - c.y) >= PX, `${c.code} 与 ${o.code} 的台数不重叠`)
  const mid = [(box.l + box.r) / 2, c.y]
  ok(crowd.every((b) => b === own || Math.hypot(mid[0] - b.x, mid[1] - b.y) > Math.hypot(mid[0] - own.x, mid[1] - own.y)), `${c.code} 的台数离自己的珠子最近`)
}
const ringed = placeCounts([bead("US", 8, 200, 150, 10)], PX, C, C, none)[0]
ok(ringed.x >= 210, "选中的描边不压台数")
eq(placeCounts([bead("A", 9, 150, 150), bead("B", 1, 165, 150), bead("C", 1, 135, 150), bead("D", 1, 150, 164), bead("E", 1, 150, 136)], PX, C, C, none), [], "四面都挡住就不写")

// Each of these is wrong if one rule is dropped: keeping clear of counts already
// set, keeping nearest its own bead, the largest first, above before below in
// the upper half and below before above in the lower.
eq(sideOf([bead("A", 11, 146, 161), bead("B", 13, 146, 157)]).sort(), ["A:right", "B:left"], "避开已经写下的台数")
eq(sideOf([bead("A", 13, 160, 148), bead("B", 13, 161, 143)]).sort(), ["A:left", "B:right"], "离自己的珠子最近")
eq(sideOf([bead("A", 3, 172, 150), bead("B", 9, 169, 139)]).sort(), ["A:left", "B:right"], "台数大的先挑")
eq(sideOf([bead("A", 13, 163, 149), bead("B", 2, 149, 156), bead("C", 10, 179, 149)]).sort(), ["A:above", "B:left", "C:right"], "上半面先上后下")
eq(sideOf([bead("A", 2, 200, 170), bead("B", 1, 212, 170), bead("C", 1, 188, 170)]), ["A:below"], "下半面先下后上")
eq(sideOf([bead("US", 12, 290, 150)]), ["US:left"], "不写到画布右边外面")
eq(sideOf([bead("US", 12, 10, 150)]), ["US:right"], "不写到画布左边外面")
eq(sideOf([bead("A", 2, 150, 290), bead("B", 1, 162, 290), bead("C", 1, 138, 290)]), ["A:above"], "不写到画布下边外面")
eq(sideOf([bead("A", 2, 150, 10), bead("B", 1, 162, 10), bead("C", 1, 138, 10)]), ["A:below"], "不写到画布上边外面")
eq(sideOf([bead("NL", 2, 156, 100), { ...bead("DE", 2, 160, 104, 10), raised: true }]), ["DE:right"], "珠子被选中的描边盖住时不写它的台数")

// At the edge a bead comes in from nothing.
eq(limb(-0.1), 0, "背面看不见")
ok(limb(0.01) < 0.05, "刚露出来时几乎透明")
eq(limb(0.5), 1, "正面不透明")
for (let z = 0; z < 1; z += 0.01) ok(limb(z + 0.01) >= limb(z) && limb(z + 0.01) - limb(z) < 0.12, `淡入连续 ${z.toFixed(2)}`)

// First sight: close to the nodes, with at least as much land in view as straight at them.
const inView = (lat: number, lon: number) => {
  const dots = landDots(COARSE)
  const [x, y, z] = unit(lat, lon)
  let sum = 0
  for (let i = 0; i < dots.length; i += 3) sum += Math.max(0, x * dots[i] + y * dots[i + 1] + z * dots[i + 2])
  return sum
}
for (const r of [{ lon: 120, lat: 22, count: 14 }, { lon: -97, lat: 38, count: 8 }, { lon: 8, lat: 35, count: 6 }, { lon: 175, lat: -25, count: 1 }, { lon: -178, lat: 0, count: 1 }]) {
  const lon = poseLon(r)
  ok(Math.abs(shortestArc(r.lon, lon)) <= 16, `首屏离舰队最多 16° (${r.lon} → ${lon})`)
  ok(inView(r.lat, lon) >= inView(r.lat, r.lon) - 1e-6, `首屏看得见的陆地不减少 (${r.lon} → ${lon})`)
}
ok(shortestArc(120, poseLon({ lon: 120, lat: 22, count: 14 })) < -8, "舰队在东亚时往大陆一侧偏")

if (failed) {
  console.error(`\n${failed} 项不通过`)
  throw new Error("globe 校验未通过")
}
console.log("globe 校验通过")
