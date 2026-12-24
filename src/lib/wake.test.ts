/// <reference types="node" />
import assert from "node:assert/strict"
import { WATER, wake } from "./wake.ts"

const SPAN = 600_000
const T = 1_800_000_000_000
/** One sample a minute, ending at T. */
const line = (rx: number[], tx: number[]) => rx.map((v, i) => ({ at: T - (rx.length - 1 - i) * 60_000, rx: v, tx: tx[i] }))
/** Every y a path passes or is pulled towards: a Bézier stays within its control points. */
const ys = (d: string) => [...d.matchAll(/-?[\d.]+,(-?[\d.]+)/g)].map((m) => Number(m[1]))
const xs = (d: string) => [...d.matchAll(/(-?[\d.]+),-?[\d.]+/g)].map((m) => Number(m[1]))

// What goes out stands above the water, what comes in hangs below it, and
// neither line ever crosses to the other's side, spikes and drops to zero included.
{
  const w = wake(line([0, 9e6, 0, 0, 5e5, 9e6, 1, 0, 3e6, 0, 0], [4e6, 0, 0, 9e6, 0, 1, 8e6, 8e6, 0, 0, 7e6]), SPAN)
  assert.ok(w)
  assert.ok(ys(w.up.line).every((y) => y <= WATER && y >= 0), "上行要在水线上方，也不出画面")
  assert.ok(ys(w.down.line).every((y) => y >= WATER && y <= 100), "下行要在水线下方，也不出画面")
  assert.ok(ys(w.up.area).every((y) => y <= WATER) && ys(w.down.area).every((y) => y >= WATER), "填色不越过水线")
  assert.ok(Math.min(...ys(w.up.line)) < 10 && Math.max(...ys(w.down.line)) > 90, "最高的一侧要用满高度")
  assert.deepEqual(w.peak, { rx: 9e6, tx: 9e6 })
}

// One scale: the same rate stands as far from the water on either side.
{
  const w = wake(line([2e6, 8e6, 2e6], [2e6, 8e6, 2e6]), SPAN)
  assert.ok(w)
  const [up, down] = [ys(w.up.line), ys(w.down.line)]
  up.forEach((y, i) => assert.ok(Math.abs(WATER - y - (down[i] - WATER)) < 0.02, "两边刻度要相同"))
  // ... and half the rate half as far.
  const half = wake(line([4e6, 4e6], [8e6, 8e6]), SPAN)
  assert.ok(half)
  assert.ok(Math.abs((half.down.now[1] - WATER) * 2 - (WATER - half.up.now[1])) < 0.05, "一半的网速离水线一半远")
}

// The newest sample is at the right edge; with less than the window behind it
// the line starts part-way, rather than stretching across.
{
  const w = wake(line([1e6, 1e6, 1e6, 1e6], [1e6, 1e6, 1e6, 1e6]), SPAN)
  assert.ok(w)
  assert.equal(w.up.now[0], 100)
  assert.equal(xs(w.up.line)[0], 70)
  assert.equal(w.up.now[1], ys(w.up.line).at(-1))
}

// Where minutes give way to pushes ten seconds apart, the line still only runs
// forward: evenly spaced tangents bent it back on itself there.
{
  const push = (s: number, v: number) => ({ at: T - s * 1_000, rx: v, tx: 5e6 - v })
  const w = wake([...[10, 9, 8, 7, 6, 5, 4, 3].map((m) => push(m * 60, m % 2 ? 1e6 : 4e6)), ...Array.from({ length: 60 }, (_, i) => push(118 - i * 2, i % 7 ? 2e6 : 5e6))], SPAN)
  assert.ok(w)
  for (const d of [w.up.line, w.down.line]) xs(d).reduce((was, x) => (assert.ok(x >= was, `曲线倒退：${was} → ${x}`), x), 0)
}

// Where the line begins, for the fade that takes the place of a cut edge.
assert.equal(wake(line([1e6, 1e6, 1e6, 1e6], [1e6, 1e6, 1e6, 1e6]), SPAN)?.from, 70)

// What is older than the window neither shows nor sets the scale or the peak.
{
  const w = wake([{ at: T - 660_000, rx: 9e9, tx: 9e9 }, ...line(Array(11).fill(1e6), Array(11).fill(2e6))], SPAN)
  assert.ok(w)
  assert.deepEqual(w.peak, { rx: 1e6, tx: 2e6 })
  assert.equal(xs(w.up.line)[0], 0)
}

// The peak is a reading, not a ten-second mean of several: it is what the
// figure above the line showed at that moment.
{
  const push = (n: number, rx: number) => ({ at: T - n * 2_000, rx, tx: 0 })
  const w = wake([push(9, 1e6), push(8, 1e6), push(7, 1e6), push(6, 7e6), push(5, 1e6), push(4, 1e6), push(3, 1e6), push(2, 1e6), push(1, 1e6), push(0, 1e6)], SPAN)
  assert.ok(w)
  assert.equal(w.peak.rx, 7e6)
}

// ... and the line reaches it: the figure is the line's measure. Drawn at its ten
// seconds' mean, a single reading of 50 MB/s stood lower than a steady 20 beside it.
{
  const push = (n: number, rx: number) => ({ at: T - n * 2_000, rx, tx: 20e6 })
  const w = wake(Array.from({ length: 60 }, (_, i) => push(59 - i, i === 31 ? 50e6 : 1e6)), SPAN)
  assert.ok(w)
  assert.deepEqual(w.peak, { rx: 50e6, tx: 20e6 })
  const [up, down] = [WATER - Math.min(...ys(w.up.line)), Math.max(...ys(w.down.line)) - WATER]
  assert.ok(down > 40, `最高的读数要用满高度，实得 ${down}`)
  assert.ok(Math.abs(up / down - 20 / 50) < 0.01, `两侧的高度要和标出的最高值同比，实得 ${up / down}`)
}

// The dot at the right edge is the newest reading, as the figure above it is.
{
  const push = (n: number, rx: number) => ({ at: T - n * 2_000, rx, tx: 1e6 })
  const w = wake(Array.from({ length: 60 }, (_, i) => push(59 - i, i === 59 ? 0 : 8e6)), SPAN)
  assert.ok(w)
  assert.deepEqual(w.down.now, [100, WATER], "网速刚归零，圆点要落到水线上")
}

// A burst just before the window, whatever second the window's edge falls on:
// neither the scale nor the peak is its.
for (const ago of [601, 605, 630, 655]) {
  const minutes = [...Array(10)].map((_, i) => ({ at: T - (ago - 60 * (i + 1)) * 1_000, rx: 1e6, tx: 1e6 }))
  const w = wake([{ at: T - ago * 1_000, rx: 1e8, tx: 1e6 }, ...minutes, { at: T, rx: 1e6, tx: 1e6 }], SPAN)
  assert.ok(w)
  assert.deepEqual(w.peak, { rx: 1e6, tx: 1e6 })
  assert.ok(w.down.now[1] - WATER > 40, `${ago} 秒前的突发压平了画面里的线：${w.down.now[1] - WATER}`)
  assert.ok(ys(w.down.line).every((y) => y <= 100))
}

// Minutes nobody has are left open, not bridged; and the line starts where the
// readings do, not at a point worked out across the gap.
{
  const at = (s: number) => ({ at: T - s * 1_000, rx: 3e6, tx: 2e6 })
  const w = wake([at(600), at(540), at(480), at(60), at(0)], SPAN)
  assert.ok(w)
  for (const d of [w.up.line, w.down.line, w.up.area, w.down.area]) assert.equal(d.match(/M/g)?.length, 2, "缺口处要断开")
  assert.equal(w.from, 0)
  assert.equal(wake([at(660), at(300), at(240), at(0)], SPAN)?.from, 50)
  // Alone between two gaps, a reading is still on the drawing.
  assert.equal(wake([at(500), at(300), at(60), at(0)], SPAN)?.up.line.match(/M/g)?.length, 3)
}
// The hub's minutes meet the live pushes up to a minute and a half apart: no gap.
{
  const w = wake([...[449, 389, 329, 269].map((s) => ({ at: T - s * 1_000, rx: 1e6, tx: 1e6 })), ...Array.from({ length: 90 }, (_, i) => ({ at: T - (178 - i * 2) * 1_000, rx: 1e6, tx: 1e6 }))], SPAN)
  assert.equal(w?.up.line.match(/M/g)?.length, 1)
}

// Nothing moving: still water, both lines on it.
{
  const w = wake(line([0, 0, 0], [0, 0, 0]), SPAN)
  assert.ok(w)
  assert.ok([...ys(w.up.line), ...ys(w.down.line)].every((y) => y === WATER))
}

// A line needs two points: the second push gives it, two seconds after the first.
assert.ok(wake([{ at: T - 2_000, rx: 1e6, tx: 1e6 }, { at: T, rx: 1e6, tx: 1e6 }], SPAN))
assert.equal(wake([], SPAN), null)
assert.equal(wake(line([1e6], [1e6]), SPAN), null)
console.log("wake 校验通过")
