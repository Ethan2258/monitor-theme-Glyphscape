/// <reference types="node" />
import assert from "node:assert/strict"
import { WATER, awaited, wake } from "./wake.ts"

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

// The dot at the right edge is the newest reading, as the figure above it is,
// wherever in its ten seconds that falls.
for (const s of [0, 2, 4, 6, 8]) {
  const push = (n: number, rx: number) => ({ at: T + s * 1_000 - n * 2_000, rx, tx: 1e6 })
  const w = wake(Array.from({ length: 60 }, (_, i) => push(59 - i, i === 59 ? 0 : 8e6)), SPAN)
  assert.ok(w)
  assert.deepEqual(w.down.now, [100, WATER], "网速刚归零，圆点要落到水线上")
}

// A burst in the last few seconds stays on the line while its ten seconds fill
// up: drawn as the newest, gone for three pushes, it then came back as their mean.
{
  const heights = [2, 4, 6, 8].map((s) => {
    const w = wake(Array.from({ length: 60 }, (_, i) => ({ at: T + s * 1_000 - (59 - i) * 2_000, rx: 1e6, tx: 1e6 }))
      .map((p) => (p.at === T + 2_000 ? { ...p, rx: 8e6 } : p.at === T - 60_000 ? { ...p, rx: 1e7 } : p)), SPAN)
    assert.ok(w)
    const near = [...w.down.line.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].filter((m) => Number(m[1]) > 97)
    return Math.max(...near.map((m) => Number(m[2]))) - WATER
  })
  assert.ok(heights.every((h) => Math.abs(h - 36.8) < 0.1), `刚发生的突发要留在原来的高度：${heights}`)
}
// Pushes that vary a little meet the hub's minutes, which are means, without a
// step: drawn by their highest, opening the page looked like a rise in traffic.
{
  let seed = 3
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const w = wake([...[9, 8, 7, 6, 5, 4, 3].map((m) => ({ at: T - m * 60_000, rx: 5e6, tx: 5e6 })), ...Array.from({ length: 75 }, (_, i) => ({ at: T - (74 - i) * 2_000, rx: 4.5e6 + rnd() * 1e6, tx: 5e6 }))], SPAN)
  assert.ok(w)
  const live = [...w.down.line.matchAll(/ (-?[\d.]+),(-?[\d.]+)(?= C|$)/g)].filter((m) => Number(m[1]) > 77 && Number(m[1]) < 99).map((m) => Number(m[2]) - WATER)
  const mean = live.reduce((a, b) => a + b, 0) / live.length
  assert.ok(live.length > 8 && Math.abs(mean / ((46 * 5e6) / w.peak.rx) - 1) < 0.02, `接缝处有台阶：${mean}`)
}
// Two bursts of much the same speed are as high as each other, whichever is the highest.
{
  const w = wake(Array.from({ length: 60 }, (_, i) => ({ at: T - (59 - i) * 2_000, rx: i === 20 ? 8e6 : i === 50 ? 8.1e6 : 1e6, tx: 1e6 })), SPAN)
  assert.ok(w)
  assert.ok(ys(w.down.line).some((y) => Math.abs(y - WATER - (46 * 8) / 8.1) < 0.1), "差不多的两次突发要画得差不多高")
}

// The last stretch to the dot is no hook for a push or two that have just begun
// their ten seconds: the point before it stands four seconds off.
for (const s of [2, 4, 6, 8, 10]) {
  const w = wake(Array.from({ length: 60 }, (_, i) => ({ at: T + s * 1_000 - (59 - i) * 2_000, rx: i % 2 ? 2.8e6 : 3e6, tx: 1e6 })), SPAN)
  assert.ok(w)
  const ends = w.down.line.split(" C").slice(1).map((c) => Number(c.split(" ").at(-1)!.split(",")[0]))
  assert.ok(100 - ends[ends.length - 2] >= 0.66, `右端最后一段太窄：${100 - ends[ends.length - 2]}`)
}

// The highest of one side stands on that side alone: the other keeps its mean.
{
  const w = wake(Array.from({ length: 60 }, (_, i) => ({ at: T - (59 - i) * 2_000, rx: i % 2 ? 1e6 : 7e6, tx: i === 31 ? 3e6 : 1e6 })), SPAN)
  assert.ok(w)
  const low = Math.min(...[...w.down.line.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].filter((m) => Number(m[1]) > 85 && Number(m[1]) < 95).map((m) => Number(m[2]))) - WATER
  assert.ok(low > 15, `上行最高的那一刻，下行线不该跌到 ${low}`)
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
// ... on the quieter side too, whose own highest is far below the scale's top.
{
  const w = wake([{ at: T - 601_000, rx: 1e7, tx: 1e8 }, ...[...Array(10)].map((_, i) => ({ at: T - (541 - 60 * i) * 1_000, rx: 1e7, tx: 1e6 })), { at: T, rx: 1e7, tx: 1e6 }], SPAN)
  assert.ok(w)
  assert.ok(WATER - Math.min(...ys(w.up.line)) < 4.7, "安静的一侧不能画出窗口里没有的尖峰")
}

// Minutes nobody has are left open, not bridged; and the line starts where the
// readings do, not at a point worked out across the gap.
const at = (s: number) => ({ at: T - s * 1_000, rx: 3e6, tx: 2e6 })
{
  const w = wake([at(600), at(540), at(480), at(60), at(0)], SPAN)
  assert.ok(w)
  for (const d of [w.up.line, w.down.line, w.up.area, w.down.area]) assert.equal(d.match(/M/g)?.length, 2, "缺口处要断开")
  assert.equal(w.from, 0)
  assert.equal(wake([at(660), at(300), at(240), at(0)], SPAN)?.from, 50)
  // Longer than the window, it starts at the very edge, wherever the minutes fall.
  assert.equal(wake([630, 570, 510, 450, 390, 330, 270, 210, 150, 90, 30, 0].map(at), SPAN)?.from, 0)
  // One minute missing of the hub's.
  assert.equal(wake([at(600), at(540), at(480), at(360), at(300), at(240)], SPAN)?.up.line.match(/M/g)?.length, 2)
  // A reading alone is no line; the newest still has its dot.
  const lone = wake([at(500), at(300), at(240), at(0)], SPAN)
  assert.equal(lone?.up.line.match(/M/g)?.length, 1)
  assert.equal(lone?.from, 50)
  assert.equal(lone?.up.now[0], 100)
  assert.equal(wake([at(650), at(0)], SPAN), null, "窗口里没有线可画")
  assert.equal(wake([at(300), at(0)], SPAN), null)
}
// What has no line drawn sets neither the scale nor the peak: a figure nobody
// can find on the drawing, with everything on it pressed flat.
{
  const w = wake([{ at: T - 500_000, rx: 1e8, tx: 1e8 }, at(300), at(240), at(180), at(120), at(60), at(0)], SPAN)
  assert.deepEqual(w?.peak, { rx: 3e6, tx: 2e6 })
  assert.equal(w?.down.now[1], WATER + 46)
}
// Eight seconds of pushes and then a gap are a line, short as it is.
{
  const w = wake([...[138, 136, 134, 132, 130].map((s) => ({ at: T - s * 1_000, rx: 5e7, tx: 1e6 })), at(0)], SPAN)
  assert.deepEqual(w?.peak, { rx: 5e7, tx: 2e6 })
  assert.equal(Math.max(...ys(w!.down.line)), WATER + 46)
}
// The hub's minutes are left out within half a minute of a push, so between two
// stretches of pushes up to two minutes are empty with none of them missing. Not
// a gap, and not one on some pushes and none on others.
for (const hidden of [89, 95, 105, 119]) for (let s = 0; s < 10; s++) {
  const pushes = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({ at: T + (from + i * 2) * 1_000, rx: 1e6, tx: 1e6 }))
  const w = wake([...pushes(-hidden - 60, 31), ...pushes(0, s + 2)], SPAN)
  assert.equal(w?.up.line.match(/M/g)?.length, 1, `空了 ${hidden} 秒不是缺口（第 ${s} 次推送）`)
}

// Histories of every kind, pushed to one reading at a time: the line runs forward
// inside the box, comes within an eighth of the highest of each side, ends at the
// newest, and on the same scale what it has drawn further back than the ten
// seconds under way stays where it was.
{
  let seed = 7
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const points = (d: string) => d.split(/ ?M| C/).filter(Boolean).map((c) => c.split(" ").at(-1)!.split(",").map(Number))
  for (let round = 0; round < 300; round++) {
    const every = rnd() < 0.3 ? 5_000 : 2_000
    const reading = (at: number) => ({ at, rx: rnd() < 0.1 ? rnd() * 5e7 : rnd() * 2e6, tx: rnd() < 0.1 ? 0 : rnd() * 3e6 })
    let t = T + Math.floor(rnd() * 10_000)
    const all = Array.from({ length: Math.floor(rnd() * 11) }, (_, i) => reading(t - i * 60_000)).reverse()
    t += 31_000
    let was = null as { end: number; top: number; rx: number[][] } | null
    for (let i = 0; i < 40; i++, t += rnd() < 0.02 ? 150_000 : every) {
      all.push(reading(t))
      const w = wake(all, SPAN)
      if (!w) continue
      const [up, down] = [points(w.up.line), points(w.down.line)]
      for (const p of [up, down]) p.reduce((x, [y]) => (assert.ok(y >= x, "曲线倒退"), y), 0)
      assert.ok(ys(w.up.line).every((y) => y >= 4 && y <= WATER) && ys(w.down.line).every((y) => y >= WATER && y <= 96), "出了画面")
      assert.ok([w.up.line, w.down.line].every((d) => d.split("M").slice(1).every((run) => run.includes("C"))), "只有一个点的线")
      if (all[all.length - 1].at - (all[all.length - 2]?.at ?? 0) < 120_000) assert.deepEqual([up.at(-1), down.at(-1)], [w.up.now, w.down.now], "线要接到圆点")
      const top = Math.max(w.peak.rx, w.peak.tx)
      const near = (y: number, v: number) => Math.abs(Math.abs(y - WATER) - (46 * v) / top) < 0.02
      // The newest, alone after a gap, is a dot.
      const reach = (ys: number[][]) => Math.max(...ys.map(([, y]) => Math.abs(y - WATER)))
      assert.ok(reach([...up, w.up.now]) > 46 * (w.peak.tx / top - 1 / 8) - 0.02 && reach([...down, w.down.now]) > 46 * (w.peak.rx / top - 1 / 8) - 0.02, "线离标出的最高值太远")
      assert.ok(near(w.down.now[1], all[all.length - 1].rx) && w.down.now[0] === 100, "圆点不是最新读数")
      // Back to times and rates, leaving out the left edge and the last ten seconds.
      const rx = down.map(([x, y]) => [t - (100 - x) * 6_000, ((y - WATER) / 46) * top])
      for (const [at, v] of was?.top === top ? was.rx : []) {
        if (at < t - SPAN + 61_000 || at > was!.end - 10_100) continue
        assert.ok(rx.some(([a, b]) => Math.abs(a - at) < 100 && Math.abs(b - v) < 0.0006 * top), `第 ${round} 组：已画出的点动了`)
      }
      was = { end: t, top, rx }
    }
  }
}

// Nothing moving: still water, both lines on it.
{
  const w = wake(line([0, 0, 0], [0, 0, 0]), SPAN)
  assert.ok(w)
  assert.ok([...ys(w.up.line), ...ys(w.down.line)].every((y) => y === WATER))
}

// A line needs two points: the second push gives it, two seconds after the first.
for (const s of [0, 2, 4]) assert.ok(wake([{ at: T + s * 1_000, rx: 1e6, tx: 1e6 }, { at: T + (s + 2) * 1_000, rx: 1e6, tx: 1e6 }], SPAN))
// Where nothing is known the water says so, rather than lying still as if
// nothing had moved: before the first reading, and in a gap.
{
  const whole = wake(line(Array(12).fill(1e6), Array(12).fill(1e6)), SPAN)
  assert.deepEqual(whole?.gaps, [])
  assert.deepEqual(wake(line([1e6, 1e6, 1e6, 1e6], [1e6, 1e6, 1e6, 1e6]), SPAN)?.gaps, [[0, 70]])
  const at = (minute: number) => ({ at: T - minute * 60_000, rx: 1e6, tx: 1e6 })
  assert.deepEqual(wake([10, 9, 8, 3, 2, 1, 0].map(at), SPAN)?.gaps, [[20, 70]])
  // A reading alone at the end has a gap before it and no line of its own.
  assert.deepEqual(wake([10, 9, 8, 0].map(at), SPAN)?.gaps, [[20, 100]])
}

// With the history on its way, a sliver at the right edge is not yet shown as
// the last ten minutes, nor its highest as theirs. A line of a minute is, and
// so is any where nothing more is coming.
{
  const sliver = wake([{ at: T - 4_000, rx: 1e6, tx: 1e6 }, { at: T, rx: 1e6, tx: 1e6 }], SPAN)
  const minutes = wake(line([1e6, 1e6, 1e6], [1e6, 1e6, 1e6]), SPAN)
  assert.ok(sliver && minutes)
  assert.equal(awaited(null, true), true)
  assert.equal(awaited(sliver, true), true)
  assert.equal(awaited(minutes, true), false)
  assert.equal(awaited(sliver, false), false)
  assert.equal(awaited(null, false), false)
  // Five seconds of it three minutes ago, as after a page hidden early on, are no more of it for standing further left.
  const early = wake([180_000, 178_000, 176_000, 0].map((ago) => ({ at: T - ago, rx: 1e6, tx: 1e6 })), SPAN)
  assert.ok(early)
  assert.equal(awaited(early, true), true)
}

// A machine that went quiet four minutes ago: its line ends there, not at the
// right edge, and no dot says where it is now.
{
  const at = (minute: number) => ({ at: T - minute * 60_000, rx: 1e6, tx: 1e6 })
  const none = (minute: number) => ({ at: T - minute * 60_000, rx: 0, tx: 0, silent: true })
  const quiet = wake([...[10, 9, 8, 7, 6, 5, 4].map(at), ...[3, 2, 1, 0].map(none)], SPAN)
  assert.ok(quiet)
  assert.deepEqual(quiet.gaps, [[60, 100]])
  assert.equal(Math.max(...xs(quiet.up.line)), 60)
  assert.equal(quiet.live, false)
  assert.equal(wake([2, 1, 0].map(at), SPAN)?.live, true)
  assert.equal(wake([...[12, 11].map(at), none(0)], SPAN), null)
  // Down for a hundred seconds: no line across them, though its readings stand
  // nearer than two minutes of the hub with one missing between them.
  const reboot = wake([...[10, 9, 8, 7, 6, 5, 4].map(at), ...[3.5, 3, 2.5].map(none), ...[2.4, 2, 1, 0].map(at)], SPAN)
  assert.deepEqual(reboot?.gaps, [[60, 76]])
  // One reading with silence round it draws nothing, and sets no scale.
  const burst = wake([...[10, 9, 8].map(at), none(6), { ...at(4), rx: 9e8, tx: 9e8 }, none(3), none(0)], SPAN)
  assert.deepEqual(burst?.peak, { rx: 1e6, tx: 1e6 })
  // Where the last stretch of line ends, for a short one alone to be faded in by its own length.
  assert.equal(reboot?.to, 100)
  assert.equal(quiet.to, 60)
  assert.equal(wake([2, 1, 0].map(at), SPAN)?.to, 100)
  // Come online two minutes ago: nothing is known of the time before.
  assert.deepEqual(wake([...[10, 8, 6, 4].map(none), ...[2, 1, 0].map(at)], SPAN)?.gaps, [[0, 80]])
}
assert.equal(wake([], SPAN), null)
assert.equal(wake(line([1e6], [1e6]), SPAN), null)
console.log("wake 校验通过")
