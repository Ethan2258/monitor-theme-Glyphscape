import { overviewLines } from "./overview.ts"

let failed = 0
function ok(cond: boolean, what: string) {
  if (!cond) {
    failed++
    console.error(`✗ ${what}`)
  }
}
const count = (d: string) => (d.match(/[ML]/g) ?? []).length
const xs = (d: string) => [...d.matchAll(/[ML]([\d.-]+),/g)].map((m) => Number(m[1]))

// Six hours at a sample a minute, beside a probe asked every other minute: the
// slow one's samples fall in every other row, whichever row the window starts on.
const from = 1_800_000_000
const six = (shift: number) => Array.from({ length: 361 }, (_, i) => ({ ts: from + i * 60, m1: 50 + (i % 7), m2: (i + shift) % 2 ? 90 : null }))
const window: [number, number] = [from, from + 360 * 60]
for (const shift of [0, 1]) {
  const [fast, slow] = overviewLines(six(shift), ["m1", "m2"], window, 300)
  ok(count(fast) >= 150 && count(fast) <= 302, `每分钟一次的线点数合适（${count(fast)}）`)
  ok(count(slow) >= 90, `每两分钟一次的线没有丢（起点 ${shift}，${count(slow)} 个点）`)
}
// A day, a probe asked every six minutes among rows every two.
const day = Array.from({ length: 721 }, (_, i) => ({ ts: from + i * 120, m1: 40, m2: i % 3 === 1 ? 80 : undefined }))
ok(count(overviewLines(day, ["m1", "m2"], [from, from + 86400], 300)[1]) >= 120, "一天里每六分钟一次的线没有丢")

// The newest sample is always there, and the line runs left to right within the track.
const [line] = overviewLines(six(0), ["m1"], window, 100)
ok(xs(line).at(-1) === 100, "最新一点在右端")
ok(xs(line).every((x, i, all) => x >= 0 && x <= 100 && (i === 0 || x > all[i - 1])), "从左到右，不出轨道")
// The same samples are picked when a refresh moves the window on by a minute.
const later = [...six(0).slice(1), { ts: from + 361 * 60, m1: 50, m2: null }]
const at = (d: string, w: number) => new Set(xs(d).slice(1, -2).map((x) => Math.round((x / 100) * 360 + w)))
const a = at(overviewLines(six(0), ["m1"], window, 100)[0], 0)
const b = at(overviewLines(later, ["m1"], [from + 60, from + 361 * 60], 100)[0], 1)
ok([...b].filter((x) => a.has(x)).length > b.size * 0.9, "刷新后取的还是那些点")

// Samples outside the window are left out, of the scale as well: the hub's first bucket may start before it.
const wide = [{ ts: from - 60, m1: 900 }, { ts: from, m1: 10 }, { ts: from + 180 * 60, m1: 90 }, { ts: from + 360 * 60, m1: 50 }, { ts: from + 400 * 60, m1: -900 }]
ok(overviewLines(wide, ["m1"], window, 300)[0] === "M0.00,100.0L50.00,0.0L100.00,50.0", "窗口外的样本不画，高值在上")
// A timeout is a gap in the samples, not a zero.
const lost = [{ ts: from, m1: 40 }, { ts: from + 60, m1: null }, { ts: from + 120, m1: 60 }]
ok(overviewLines(lost, ["m1"], [from, from + 120], 300)[0] === "M0.00,100.0L100.00,0.0", "超时不当成 0")

ok(overviewLines([], ["m1"], window, 300)[0] === "", "没有数据时是空线")
ok(!/NaN|Infinity/.test(overviewLines([{ ts: from, m1: 40 }], ["m1", "m2"], window, 300).join()), "只有一个点也不出错")

if (failed) {
  console.error(`\n${failed} 项不通过`)
  throw new Error("overview 校验未通过")
}
console.log("overview 校验通过")
