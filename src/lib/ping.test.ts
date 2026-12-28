/// <reference types="node" />
// The latency store behind the strips (ping.ts): what it asks for, when, and what it keeps. Run with `npm test`.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

type Ping = typeof import("./ping.ts")
const saved = new Map<string, string>()
const session = new Map<string, string>()
const storage = (map: Map<string, string>) => ({ getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) })
Object.assign(globalThis, { localStorage: storage(saved), sessionStorage: storage(session) })
let ahead = 0
const clock = Date.now
Date.now = () => clock() + ahead
const now = () => Date.now()
/** What listens for the browser's `online` event: the queue, then each store opened. */
const hears: (() => void)[] = []
Object.assign(globalThis, { addEventListener: (type: string, fn: () => void) => void (type === "online" && hears.push(fn)) })
/** A store of its own, as a page freshly opened has. */
let opened = 0
const open = async (): Promise<Ping> => await import("./ping.ts" + `?${opened++}`)

const probes = { 1: "北京电信", 2: "北京联通" }
/** `n` answers of `ms`, a minute apart, up to now. */
const answers = (n: number, ms: number, task_id = 1) =>
  Array.from({ length: n }, (_, i) => ({ task_id, ts: Math.floor(now() / 1000) - (n - 1 - i) * 60, latency: ms }))
let asked: string[] = []
type Answer = { ping: { task_id: number; ts: number; latency: number | null }[]; probes: Record<string, string>; loss: Record<string, number>; step?: number; metrics?: unknown[] }
let strip = (): Answer => ({ ping: answers(60, 205), probes, loss: {} })
let day = (): Answer => ({ ping: answers(61, 106), probes: {}, loss: {}, step: 1440 })
/** Holds back what is asked for of a whole day, or of less. */
let gate: Promise<void> | null = null
let stripGate: Promise<void> | null = null
let broken: false | "strip" | "day" | "both" = false
/** Nodes whose history never comes. */
const lost = new Set<number>()
globalThis.fetch = (async (url: string) => {
  asked.push(url.replace(/^\/api\/nodes\//, "").replace(/\/metrics\?series=ping&hours=(\d+).*/, "/$1"))
  const whole = url.includes("hours=24")
  const held = whole ? gate : stripGate
  // Read as it is asked, whatever changes while it waits.
  const fails = broken === "both" || broken === (whole ? "day" : "strip") || lost.has(Number(/nodes\/(\d+)/.exec(url)![1]))
  if (held) await held
  if (fails) return { ok: false, status: 502, headers: new Headers(), text: async () => "" }
  return { ok: true, status: 200, json: async () => (whole ? day() : strip()) }
}) as unknown as typeof fetch
const settled = () => new Promise((r) => setTimeout(r, 15))
const shown = (p: Ping, id: number, hours = 1) => p.probeLines(p.entryOf(p.keyOf(id, hours)), "电信", hours, 0)[0]
const on = (p: Ping, id: number, hours = 1) => {
  const off = [p.want(p.keyOf(id, hours)), p.watch(id)]
  p.load(id, hours)
  return () => off.forEach((fn) => fn())
}

// The strip first, then the day, once; what is clear comes from the day.
{
  const p = await open()
  on(p, 1)
  await settled()
  assert.deepEqual(asked, ["1/1", "1/24"])
  assert.deepEqual([shown(p, 1).latest, shown(p, 1).clear, shown(p, 1).clearOf], [205, 106, 24])
  p.load(1, 1)
  await settled()
  assert.equal(asked.length, 2, "都还新鲜，不再问")
  // Kept from visit to visit: the next has it with its first strip.
  asked = []
  const next = await open()
  on(next, 1)
  await settled()
  assert.deepEqual(asked, ["1/1"])
  assert.equal(shown(next, 1).clear, 106)
  console.log("先问色块，再问一天，存到下次")
}

// A card scrolled past before its day came is asked again when it comes back,
// though its strip is still fresh: it stayed grey for up to a minute.
{
  saved.clear()
  asked = []
  const p = await open()
  const busy = [on(p, 1), on(p, 2), on(p, 3)]
  const off = on(p, 4)
  const seen = p.listen("4:1", () => off())
  await settled()
  seen()
  assert.ok(asked.includes("4/1") && !asked.includes("4/24"), asked.join())
  assert.equal(shown(p, 4).clear, undefined, "还不知道顺畅时是多少")
  on(p, 4)
  await settled()
  assert.ok(asked.includes("4/24"), "回到屏幕上就补问")
  assert.equal(shown(p, 4).clear, 106)
  busy.forEach((fn) => fn())
  console.log("划走再回来，补问一天")
}

// The operator's window changed while the day was on its way: the new one gets it too.
{
  saved.clear()
  const p = await open()
  let release = () => {}
  gate = new Promise((r) => (release = r))
  on(p, 5, 1)
  await settled()
  on(p, 5, 6)
  await settled()
  assert.equal(shown(p, 5, 6).clear, undefined)
  release()
  gate = null
  await settled()
  assert.deepEqual([shown(p, 5, 1).clear, shown(p, 5, 6).clear], [106, 106])
  console.log("换了时间范围，两边都拿到")
}

// A sort by latency reads every node's figure and colours none of them.
{
  saved.clear()
  asked = []
  const p = await open()
  p.want("6:1")
  p.load(6, 1)
  await settled()
  assert.deepEqual(asked, ["6/1"])
  p.watch(6)
  p.load(6, 1)
  await settled()
  assert.deepEqual(asked, ["6/1", "6/24"], "卡片到了屏幕上才问")
  console.log("按延迟排序不多问一天")
}

// A refresh that fails leaves what was shown, colours and all.
{
  saved.clear()
  const p = await open()
  on(p, 7)
  await settled()
  ahead += 61_000
  broken = "both"
  p.load(7, 1)
  await settled()
  const entry = p.entryOf("7:1")!
  assert.equal(entry.failed, true)
  assert.equal(shown(p, 7).clear, 106)
  // And is tried again at the next look.
  broken = false
  ahead += p.TICK
  p.load(7, 1)
  await settled()
  assert.equal(p.entryOf("7:1")!.failed, false)
  console.log("刷新失败保留原来的颜色，下一轮重试")
}

// Nor does it take back a day that came in while it was on its way.
{
  saved.clear()
  const p = await open()
  let day1 = () => {}, strip2 = () => {}
  gate = new Promise((r) => (day1 = r))
  on(p, 11)
  await settled()
  assert.equal(shown(p, 11).clear, undefined, "一天的数据还没到")
  ahead += 61_000
  stripGate = new Promise((r) => (strip2 = r))
  broken = "strip"
  p.load(11, 1)
  await settled()
  gate = stripGate = null
  day1()
  await settled()
  assert.equal(shown(p, 11).clear, 106)
  strip2()
  await settled()
  broken = false
  assert.equal(p.entryOf("11:1")!.failed, true)
  assert.equal(shown(p, 11).clear, 106)
  console.log("刷新期间到的一天，刷新失败也留着")
}

// The strips come before the days, also when both are due.
{
  saved.clear()
  const p = await open()
  const ids = [12, 13, 14, 15]
  broken = "day"
  ids.forEach((id) => on(p, id))
  await settled()
  broken = false
  ahead += 61_000
  asked = []
  ids.forEach((id) => p.load(id, 1))
  await settled()
  assert.deepEqual(asked.slice(0, 2), ["12/1", "13/1"])
  assert.ok(asked.indexOf("15/1") < asked.indexOf("13/24"), asked.join())
  assert.equal(asked.length, 8)
  // And a day never had before one that is only to be had anew.
  ahead += 61 * 60_000
  asked = []
  const colours = [12, 26, 27].map((id) => on(p, id))
  await settled()
  assert.ok(asked.indexOf("26/24") < asked.indexOf("12/24"), asked.join())
  colours.forEach((fn) => fn())
  console.log("刷新时先问色块")
}

// Scrolled past before its turn, a query is dropped, and that is no failure.
{
  saved.clear()
  asked = []
  const p = await open()
  let release = () => {}
  stripGate = new Promise((r) => (release = r))
  const busy = [on(p, 16), on(p, 17)]
  on(p, 18)()
  release()
  stripGate = null
  await settled()
  assert.ok(!asked.includes("18/1"), asked.join())
  assert.equal(p.entryOf("18:1"), undefined, "没问过，不算失败")
  busy.forEach((fn) => fn())
  // The same for its day, queued when it was still there.
  gate = new Promise((r) => (release = r))
  on(p, 19)
  on(p, 20)
  const off = on(p, 21)
  await settled()
  assert.deepEqual(asked.slice(-3), ["21/1", "19/24", "20/24"])
  off()
  gate = null
  release()
  await settled()
  assert.ok(!asked.includes("21/24"), asked.join())
  console.log("划走的不问，也不算失败")
}

// A day that cannot be had is asked for again in a minute, not in an hour, and
// what it stood in for does not pass for new: failing for good, it never aged.
{
  saved.clear()
  const p = await open()
  on(p, 22)
  await settled()
  const [[, first]] = JSON.parse(saved.get("inkpond:clear")!)
  ahead += 61 * 60_000
  broken = "day"
  asked = []
  p.load(22, 1)
  await settled()
  assert.deepEqual(asked, ["22/1", "22/24"])
  assert.equal(shown(p, 22).clear, 106, "先用着原来的")
  assert.equal(JSON.parse(saved.get("inkpond:clear")!)[0][1].at, first.at, "没有当成新的存")
  ahead += 30_000
  p.load(22, 1)
  await settled()
  assert.equal(asked.length, 2, "半分钟里不再问")
  ahead += 31_000
  p.load(22, 1)
  await settled()
  assert.deepEqual(asked.slice(2), ["22/1", "22/24"])
  // A day on, it is no longer to be gone by.
  ahead += 24 * 60 * 60_000
  p.load(22, 1)
  await settled()
  assert.deepEqual([shown(p, 22).clear, shown(p, 22).clearOf], [205, 1])
  broken = false
  console.log("一天的查询失败，旧值照常过期")
}

// The line back, what failed on the cards in view is asked for at once.
{
  saved.clear()
  const p = await open()
  broken = "both"
  on(p, 23)
  on(p, 24)()
  await settled()
  assert.equal(p.entryOf("23:1")!.failed, true)
  broken = false
  asked = []
  hears.at(-1)!()
  await settled()
  assert.deepEqual(asked, ["23/1", "23/24"])
  assert.equal(shown(p, 23).clear, 106)
  // A day that failed by itself too: by the strip's own the line passed for clear.
  broken = "day"
  on(p, 25)
  await settled()
  assert.deepEqual([shown(p, 25).clear, shown(p, 25).clearOf], [205, 1])
  broken = false
  asked = []
  hears.at(-1)!()
  await settled()
  assert.deepEqual(asked, ["25/24"], "读到了的不重问")
  assert.equal(shown(p, 25).clear, 106)
  console.log("网络恢复后马上补问")
}

// What the browser kept: nothing from a clock that ran ahead, nothing a day
// old, and nothing unreadable is an error.
{
  const kept = (at: number) => JSON.stringify([[8, { at, usual: { 1: 50 } }]])
  for (const [what, value] of [["来自未来", kept(now() + 86_400_000)], ["过了一天", kept(now() - 86_400_001)], ["不是 JSON", "{"], ["不是列表", "7"], ["空的条目", "[null]"], ["null", "null"]]) {
    saved.set("inkpond:clear", value)
    asked = []
    const p = await open()
    on(p, 8)
    await settled()
    assert.deepEqual(asked, ["8/1", "8/24"], what)
    assert.equal(shown(p, 8).clear, 106, what)
  }
  console.log("存坏的、过期的、来自未来的都重新问")
}

// Too few answers to say: the fastest of five is one lucky answer.
{
  saved.clear()
  strip = () => ({ ping: [...answers(4, 205).map((a) => ({ ...a, ts: a.ts - 60 })), ...answers(1, 90)], probes, loss: {}, step: 60 })
  day = () => ({ ping: answers(2, 90), probes: {}, loss: {}, step: 1440 })
  const p = await open()
  on(p, 9)
  await settled()
  assert.equal(shown(p, 9).clear, null)
  // A probe the day hardly knows, once the strip's own window can say.
  strip = () => ({ ping: answers(12, 205), probes, loss: {}, step: 60 })
  ahead += 61_000
  p.load(9, 1)
  await settled()
  assert.deepEqual([shown(p, 9).clear, shown(p, 9).clearOf], [205, 1])
  // A bucket of many answers counts for them: ten buckets of a day are four
  // hours, for which a new probe was grey.
  for (const [hours, step, short] of [[1, 60, 11], [6, 360, 3], [24, 1440, 2]]) {
    for (const [n, clear] of [[short, null], [short + 1, 205]] as const) {
      saved.clear()
      const next = await open()
      strip = () => ({ ping: answers(n, 205), probes, loss: {}, step })
      if (hours === 24) day = strip
      on(next, 9, hours)
      await settled()
      assert.equal(next.probeLines(next.entryOf(next.keyOf(9, hours)), "电信", hours, 0)[0].clear, clear, `${hours} 小时 ${n} 段`)
    }
  }
  console.log("样本太少时先不下结论")
}

// A strip of a whole day has its own to go by, and asks for no other.
{
  saved.clear()
  asked = []
  day = () => ({ ping: answers(60, 120), probes, loss: {} })
  const p = await open()
  on(p, 10, 24)
  await settled()
  assert.deepEqual(asked, ["10/24"])
  assert.deepEqual([p.entryOf("10:24")!.usual, p.probeLines(p.entryOf("10:24"), "电信", 24, 0)[0].clear], [null, 120])
  console.log("色块本身是一天时只问一次")
}

// A page opened again in the same tab has the strips of the last at its first
// look, and asks for no more than they lack.
{
  const { recordKept, recordMeSnapshot, recordNodesSnapshot } = await import("./admin.ts")
  saved.clear()
  strip = () => ({ ping: answers(60, 205), probes, loss: { 1: 2 }, step: 60 })
  day = () => ({ ping: answers(61, 106), probes: {}, loss: {}, step: 1440 })
  const p = await open()
  on(p, 30)
  on(p, 31)
  await settled()
  recordMeSnapshot({ public_page: true })
  recordNodesSnapshot([{ id: 30, public: true }, { id: 31, public: false }])
  recordKept()
  asked = []
  const next = await open()
  assert.deepEqual([shown(next, 30).latest, shown(next, 30).clear, shown(next, 30).loss], [205, 106, 2])
  assert.deepEqual(shown(next, 30).slots, shown(p, 30).slots)
  assert.equal(next.entryOf("31:1"), undefined, "没有公开的节点不留")
  on(next, 30)
  await settled()
  assert.deepEqual(asked, [], "还新鲜，不再问")
  // A minute on it is asked for, and stands meanwhile.
  ahead += 61_000
  const later = await open()
  assert.equal(shown(later, 30).name, "北京电信")
  on(later, 30)
  await settled()
  assert.deepEqual(asked, ["30/1"])
  // Of hours ago it says nothing any more.
  ahead += 61 * 60_000
  assert.equal((await open()).entryOf("30:1"), undefined)
  // Nor what cannot be read.
  for (const none of ["{", "7", "null", "[]", '{"30:1":7}', '{"30:1":{"at":' + now() + "}}", '{"30:1":{"at":' + now() + ',"ping":[7]}}']) {
    session.set("inkpond:ping", none)
    assert.equal((await open()).entryOf("30:1"), undefined, none)
  }
  session.clear()
  console.log("重新打开时延迟条已经在了")
}

// What is clear outlasts the tab, and is of the nodes any visitor may see, like the
// list that goes with it: an operator's own, on a shared machine, were left there.
{
  const { clearSnapshots, recordKept, recordMeSnapshot, recordNodesSnapshot } = await import("./admin.ts")
  clearSnapshots()
  saved.clear()
  const kept = () => (JSON.parse(saved.get("inkpond:clear") ?? "[]") as [number][]).map(([id]) => id)
  const p = await open()
  recordMeSnapshot({ public_page: true })
  recordNodesSnapshot([{ id: 32, public: true }, { id: 33, public: false }])
  on(p, 32)
  on(p, 33)
  await settled()
  assert.deepEqual(kept(), [32])
  on(p, 34)
  await settled()
  assert.deepEqual(kept(), [32], "列表里没有的不写")
  // Signed out in the panel, which this page has made way for, with one still on its way:
  // it was written after all, whoever may see the node.
  let release = () => {}
  gate = new Promise((r) => (release = r))
  on(p, 36)
  await settled()
  clearSnapshots()
  release()
  gate = null
  await settled()
  assert.deepEqual([shown(p, 36).clear, kept()], [106, []], "退出登录以后，路上的答案不再写进来")
  recordMeSnapshot({ public_page: true })
  recordNodesSnapshot([{ id: 32, public: true }, { id: 33, public: false }])
  recordKept()
  assert.deepEqual(kept(), [32])
  recordMeSnapshot({ public_page: false })
  assert.equal(saved.has("inkpond:clear"), false)
  recordMeSnapshot({ public_page: true })
  console.log("顺畅时的延迟只留公开的节点")
}

// A strip whose last refresh failed is on screen all the same, and is kept with
// the others; of the hub's answer only what a strip is drawn from.
{
  const { recordKept, recordNodesSnapshot } = await import("./admin.ts")
  saved.clear()
  session.clear()
  strip = () => ({ ping: answers(60, 205), probes, loss: {}, step: 60, metrics: [{ ts: 1, net_rx: 1 }] })
  const p = await open()
  on(p, 35)
  await settled()
  ahead += 61_000
  broken = "both"
  p.load(35, 1)
  await settled()
  broken = false
  recordNodesSnapshot([{ id: 35, public: true }])
  recordKept()
  assert.doesNotMatch(session.get("inkpond:ping")!, /metrics|net_rx/)
  // Asked for at once, though it failed a moment ago: loaded again as the hub came back, the page had the old strips for a minute.
  const soon = await open()
  asked = []
  on(soon, 35)
  await settled()
  assert.deepEqual(asked, ["35/1"])
  const next = await open()
  assert.equal(shown(next, 35).latest, 205)
  asked = []
  ahead += next.TICK
  on(next, 35)
  await settled()
  assert.deepEqual(asked, ["35/1"], "接着重试")
  session.clear()
  console.log("刷新失败的延迟条也留着")
}

// One the hub has no answer for is soon asked for no more often than one it has: every
// fifteen seconds for as long as the page was open, it was four times as often.
{
  saved.clear()
  const p = await open()
  on(p, 61)
  await settled()
  const minutes = async (n: number) => {
    asked = []
    for (let i = 0; i < n * 4; i++) {
      ahead += p.TICK
      p.load(61, 1)
      await settled()
    }
    return asked.filter((url) => url === "61/1").length
  }
  assert.equal(await minutes(4), 4)
  broken = "strip"
  // At the next look, twice as long after that, and then as the others are.
  assert.equal(await minutes(2), 3)
  assert.equal(await minutes(8), 8)
  assert.equal(shown(p, 61).name, "北京电信", "上一次的还画着")
  // The line back, it is asked for at once; and one that has come and fails again, at the next look.
  asked = []
  hears.at(-1)!()
  await settled()
  assert.ok(asked.includes("61/1"))
  broken = false
  assert.equal(await minutes(2), 2)
  broken = "strip"
  ahead += 61_000
  p.load(61, 1)
  await settled()
  assert.equal(await minutes(1 / 4), 1)
  broken = false
  console.log("一直读不到的，不比读得到的问得勤")
}

// While the speed line's minutes are being asked for, the strips come with them.
{
  const { backfill, expectFill, speedHistory } = await import("./api.ts")
  saved.clear()
  asked = []
  speedHistory.length = 0
  const p = await open()
  p.withFill(true)
  let release = () => {}
  stripGate = new Promise((r) => (release = r))
  const filled = backfill([40, 41, 42], now() - 600_000, now())
  on(p, 42)
  release()
  stripGate = null
  await filled
  await settled()
  const both = "/metrics?hours=1&points=60"
  assert.deepEqual(asked, [`40${both}`, `41${both}`, `42${both}`, "42/24"], "一台一次，屏幕上的才问一天")
  assert.deepEqual([shown(p, 42).latest, shown(p, 42).clear], [205, 106])
  // Scrolled to later, a card has its strip already.
  assert.equal(shown(p, 41).latest, 205)
  on(p, 41)
  await settled()
  assert.deepEqual(asked.slice(4), ["41/24"])

  // One that fails is a strip that failed, where a card is waiting for it, and no more than that.
  broken = "strip"
  speedHistory.length = 0
  asked = []
  const lost = backfill([43, 44], now() - 600_000, now())
  on(p, 43)
  await lost
  await settled()
  broken = false
  assert.equal(p.entryOf("43:1")!.failed, true)
  assert.equal(p.entryOf("44:1"), undefined)
  assert.equal(asked.length, 2)
  // Fresh strips are not asked for along with the line.
  speedHistory.length = 0
  asked = []
  await backfill([40, 45], now() - 600_000, now())
  assert.deepEqual(asked, [`40${both}&series=metrics`, `45${both}`])
  // Back on the page before the list is: they wait for it, and are in the line's
  // answers, or ask for themselves where it lacks nothing.
  speedHistory.length = 0
  asked = []
  expectFill()
  on(p, 47)
  on(p, 48)()
  await settled()
  assert.deepEqual(asked, [])
  await backfill([47], now() - 600_000, now())
  await settled()
  assert.deepEqual(asked, [`47${both}`, "47/24"])
  asked = []
  expectFill()
  on(p, 49)
  await backfill([], now() - 600_000, now())
  await settled()
  assert.deepEqual(asked, ["49/1", "49/24"])
  // A card scrolled past lets go of its place at the front.
  speedHistory.length = 0
  asked = []
  stripGate = new Promise((r) => (release = r))
  const passing = backfill([50, 51, 52, 53], now() - 600_000, now())
  on(p, 53)()
  on(p, 52)
  release()
  stripGate = null
  await passing
  assert.deepEqual(asked.filter((url) => url.endsWith(both)), [50, 51, 52, 53].map((id) => `${id}${both}`))
  // Nor any where the operator shows none, or others than the last hour's.
  p.withFill(false)
  speedHistory.length = 0
  asked = []
  await backfill([46], now() - 600_000, now())
  assert.deepEqual(asked, [`46${both}&series=metrics`])
  console.log("曲线和延迟条一次问完")
}

// One machine whose history never comes has the line's minutes of the others dropped from
// the queue. Theirs did not fail for that: counted as if it had, after the hub had been away
// for forty seconds their strips stood still for eleven minutes.
{
  const { backfill, speedHistory } = await import("./api.ts")
  saved.clear()
  speedHistory.length = 0
  const p = await open()
  p.withFill(true)
  const cards = [71, 72, 73].map((id) => on(p, id))
  await settled()
  ahead += 61_000
  lost.add(70)
  asked = []
  await backfill([70, 71, 72, 73], now() - 600_000, now())
  assert.ok(!asked.some((url) => url.startsWith("73/")), asked.join())
  assert.equal(p.entryOf("73:1")!.failed, false)
  asked = []
  p.load(73, 1)
  await settled()
  assert.deepEqual(asked, ["73/1"], "卡片下一次看时就问")
  cards.forEach((fn) => fn())

  // What failed while the hub was away comes with the first fill after it, and does not wait for its own next try.
  broken = "both"
  on(p, 74)
  await settled()
  broken = false
  assert.equal(p.entryOf("74:1")!.failed, true)
  asked = []
  speedHistory.length = 0
  await backfill([74], now() - 600_000, now())
  assert.equal(asked[0], "74/metrics?hours=1&points=60")
  assert.equal(p.entryOf("74:1")!.failed, false)
  p.withFill(false)
  lost.clear()
  console.log("没轮到的不算失败，失败的跟着下一次补取")
}

// The stylesheet cuts a strip into as many blocks as there are colours in it.
{
  const { SLOTS } = await open()
  const css = readFileSync(import.meta.dirname + "/../index.css", "utf8")
  assert.equal(Number(/--each: calc\(\(100% \+ var\(--line\)\) \/ (\d+)\)/.exec(css)?.[1]), SLOTS)
  assert.equal(css.match(/%3Cuse /g)?.length, SLOTS)
  const [, wide, block] = /viewBox='0 0 ([\d.]+) 1'.*?width='([\d.]+)'/.exec(css)!
  assert.equal(Number(wide), SLOTS - 1 + Number(block), "最后一块后面没有缝")
  console.log("延迟条的块数，样式表和代码一致")
}
