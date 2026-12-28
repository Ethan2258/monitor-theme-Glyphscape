/// <reference types="node" />
import assert from "node:assert/strict"
import { api, backfill, expectFill, groupsOf, history, fillTurn, hurry, isFilling, joinFill, leaveFill, lineFrom, noList, onFill, packLine, reuseNodes, safeNodes, sample, sampleCached, shareFill, SPEED_KEPT, SPEED_WINDOW, speedHistory, throughput, Unwanted, widestGap, type Node } from "./api.ts"
import { learnClock } from "./clock.ts"

// Before the first list, history is expected; a hub that cannot be reached ends that.
{
  let told = 0
  const off = onFill(() => told++)
  assert.equal(isFilling(), true)
  noList()
  assert.deepEqual([isFilling(), told], [false, 1])
  off()
}

const node = { id: 1, metrics: { uptime: 100, cpu: 1, load: [0.1, 0.2, 0.3],
  mem_total: 1024, mem_used: 512, swap_total: 0, swap_used: 0, disk_total: 2048, disk_used: 1024,
  net_rx: 10, net_tx: 20, total_rx: 100, total_tx: 200, month_rx: 50, month_tx: 100,
  tcp: 3, udp: 4, procs: 20 } } as Node
assert.equal(safeNodes([node])[0], node)
for (const patch of [{ load: null }, { load: [1, "bad", 3] }, { cpu: "bad" }, { net_rx: Infinity }]) {
  const bad = { ...node, metrics: { ...node.metrics, ...patch } } as unknown as Node
  const result = safeNodes([bad, node])
  assert.equal(result[0].metrics, null)
  assert.equal(result[1], node)
}
console.log("invalid live reports are isolated")

// A report that says what the last one said keeps the last one's object, load
// averages and all, so its card can skip drawing; a quiet node's count of
// seconds since it was seen does too until it crosses a minute.
{
  const copy = () => structuredClone(node)
  const previous = new Map([[1, node]])
  assert.equal(reuseNodes(previous, [copy()])[0], node)
  const moved = { ...copy(), metrics: { ...copy().metrics!, load: [0.1, 0.2, 0.4] } } as Node
  assert.equal(reuseNodes(previous, [moved])[0], moved)
  const quiet = { ...copy(), metrics: null, online: false, last_seen_ago: 125 } as Node
  const quietBefore = new Map([[1, quiet]])
  assert.equal(reuseNodes(quietBefore, [{ ...quiet, last_seen_ago: 179 }])[0], quiet)
  const minuteLater = { ...quiet, last_seen_ago: 180 }
  assert.equal(reuseNodes(quietBefore, [minuteLater])[0], minuteLater)
  const neverSeen = { ...quiet, last_seen_ago: null }
  assert.equal(reuseNodes(quietBefore, [neverSeen])[0], neverSeen)
}
console.log("unchanged reports keep their objects")

// Tabs follow the node order; ungrouped nodes and a hub without the field add none.
assert.deepEqual(groupsOf([{ group: "东京" }, { group: "" }, {}, { group: "香港" }, { group: "东京" }]), ["东京", "香港"])
console.log("groups follow the node order")

// Throughput is kept per node, so any selection of them has its own line, and a
// node that is not reporting adds nothing to it.
const live = (id: number, rx: number) => ({ ...node, id, online: true, metrics: { ...node.metrics!, net_rx: rx, net_tx: 0 } }) as Node
sample([live(1, 5), live(2, 7), { ...live(3, 9), online: false }])
sample([live(2, 1)])
assert.equal(speedHistory.length, 2)
assert.deepEqual(throughput([1, 2, 3]).map((s) => s.rx), [12, 1])
assert.deepEqual(throughput([1]).map((s) => s.rx), [5, 0])
assert.deepEqual(throughput([]).map((s) => s.rx), [0, 0])
console.log("throughput is kept per node")

// A timeout is retried, since the next attempt may take a live connection; a
// read cut off by it reads as a network failure, never as the browser's message.
{
  let calls = 0
  const timeout = () => new DOMException("signal timed out", "TimeoutError")
  globalThis.fetch = async () => {
    if (++calls < 3) throw timeout()
    return { ok: true, status: 200, json: async () => ({ nodes: [] }) } as unknown as Response
  }
  assert.deepEqual(await api("/nodes"), { nodes: [] })
  assert.equal(calls, 3)
  globalThis.fetch = async () => {
    throw timeout()
  }
  await assert.rejects(api("/nodes"), { status: 0, message: "网络连接失败，稍后再试" })
  globalThis.fetch = async () =>
    ({ ok: false, status: 503, headers: new Headers({ "content-type": "text/plain" }), text: async () => { throw new DOMException("aborted", "AbortError") } }) as unknown as Response
  await assert.rejects(api("/nodes"), { status: 0 })
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => JSON.parse("<html>") }) as unknown as Response
  await assert.rejects(api("/nodes"), { status: 200, message: "收到的不是状态数据，稍后再试" })
  console.log("timeouts are retried and read as network failures")
}

// What the page asked for in its head is taken up by the first request of the
// same address, of the one kind that Chrome and Safari both match with it. Safari
// gives any later request of that kind the same old answer, so there is only one.
{
  const send = globalThis.fetch
  const asked: string[] = []
  let type = "basic"
  let calls = 0
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    asked.push(`${url} ${init?.mode ?? "平常"} ${init?.credentials ?? "平常"}`)
    if (url === "/api/slow" && ++calls === 1) throw new DOMException("signal timed out", "TimeoutError")
    return { ok: type === "basic", status: type === "basic" ? 200 : 0, type, headers: new Headers(), text: async () => "", json: async () => ({}) }
  }) as unknown as typeof fetch
  const page = { querySelectorAll: (what: string) => (what === "link[as=fetch]" ? ["/api/nodes", "/api/slow", "/api/away"].map((href) => ({ getAttribute: () => href })) : []) }
  Object.assign(globalThis, { document: page })
  const again = "./api.ts?ahead"
  const { api } = (await import(again)) as typeof import("./api.ts")
  delete (globalThis as { document?: unknown }).document
  await api("/me")
  await api("/nodes")
  await api("/nodes")
  await api("/slow")
  assert.deepEqual(asked, [
    "/api/me 平常 平常",
    "/api/nodes no-cors include",
    "/api/nodes 平常 平常",
    "/api/slow no-cors include",
    "/api/slow 平常 平常",
  ])
  // Sent on to another site, as by a wall to sign in at, the usual kind fails; this one answers with nothing.
  type = "opaque"
  await assert.rejects(api("/away"), { status: 0, dropped: true, message: "网络连接失败，稍后再试" })
  globalThis.fetch = send
  console.log("what the page asked for ahead is taken up once")
}

// Foreground priority history queries cut ahead of queued background ones.
{
  const started: string[] = []
  const gates: (() => void)[] = []
  globalThis.fetch = (async (url: string) => {
    started.push(url)
    await new Promise<void>((r) => gates.push(r))
    return { ok: true, status: 200, json: async () => ({}) }
  }) as unknown as typeof fetch
  const p1 = history("/bg1")
  const p2 = history("/bg2")
  const p3 = history("/bg3")
  const p4 = history("/fg", { rank: "high" })
  while (gates.length < 2) await new Promise((r) => setTimeout(r, 1))
  gates.shift()!()
  gates.shift()!()
  await Promise.all([p1, p2])
  while (gates.length < 2) await new Promise((r) => setTimeout(r, 1))
  gates.shift()!()
  gates.shift()!()
  await Promise.all([p3, p4])
  assert.deepEqual(started, ["/api/bg1", "/api/bg2", "/api/fg", "/api/bg3"])
  console.log("priority history queries jump the queue")
}

// The fill waits behind the cards; a card scrolled past before its turn is dropped.
{
  const started: string[] = []
  const gates: (() => void)[] = []
  globalThis.fetch = (async (url: string) => {
    started.push(url)
    await new Promise<void>((r) => gates.push(r))
    return { ok: true, status: 200, json: async () => ({}) }
  }) as unknown as typeof fetch
  let near = true
  const busy = [history("/a"), history("/b")]
  const fill = history("/fill", { rank: "low" })
  const gone = history("/gone", { wanted: () => near })
  const card = history("/card")
  const page = history("/page", { rank: "high" })
  near = false
  const release = async (n: number) => {
    while (gates.length < n) await new Promise((r) => setTimeout(r, 1))
    for (let i = 0; i < n; i++) gates.shift()!()
  }
  await release(2)
  await Promise.all(busy)
  await assert.rejects(gone, Unwanted)
  await release(2)
  await Promise.all([page, card])
  await release(1)
  await fill
  assert.deepEqual(started, ["/api/a", "/api/b", "/api/page", "/api/card", "/api/fill"])
  console.log("history ranks: page, cards, fill; unwanted cards dropped")
}

// The fill is asked for only where the line misses a minute.
{
  speedHistory.length = 0
  const t0 = 1_000_000_000_000
  for (let at = t0; at <= t0 + 600_000; at += 2_000) sample([node], at)
  assert.ok(widestGap(t0, t0 + 601_000) <= 60_000, "a full line has no gap")
  assert.equal(widestGap(t0, t0 + 700_000), 100_000, "a hidden spell at the end")
  speedHistory.splice(100, 60)
  assert.equal(widestGap(t0, t0 + 601_000), 122_000, "a hole in the middle")
  speedHistory.length = 0
  assert.equal(widestGap(t0, t0 + 600_000), 600_000, "an empty line is all gap")
  console.log("the fill looks for gaps first")
}

// A fill asked for while one runs runs after it, not never.
{
  speedHistory.length = 0
  const started: string[] = []
  const gates: (() => void)[] = []
  globalThis.fetch = (async (url: string) => {
    started.push(url)
    await new Promise<void>((r) => gates.push(r))
    return { ok: true, status: 200, json: async () => ({ metrics: [] }) }
  }) as unknown as typeof fetch
  const now = Date.now()
  const first = backfill([1], now - 600_000, now)
  const second = backfill([2], now - 300_000, now)
  while (gates.length < 1) await new Promise((r) => setTimeout(r, 1))
  assert.equal(started.length, 1, "one fill at a time")
  gates.shift()!()
  for (let i = 0; gates.length < 1; i++) {
    assert.ok(i < 500, "the second fill never started")
    await new Promise((r) => setTimeout(r, 1))
  }
  gates.shift()!()
  await Promise.all([first, second])
  assert.deepEqual(started.map((u) => u.split("?")[0]), ["/api/nodes/1/metrics", "/api/nodes/2/metrics"])
  console.log("a fill asked for during another runs after it")
}

// A push without a reading of any node asked for is no reading of zero: narrowed
// to a machine that came online two minutes ago, the overview drew it idle before.
{
  speedHistory.length = 0
  const t0 = Date.now()
  sample([live(51, 1)], t0 - 4_000)
  sample([live(51, 1), live(52, 1)], t0 - 2_000)
  sample([live(51, 1), { ...live(52, 1), online: false }], t0)
  assert.deepEqual(throughput([52]).map((e) => e.silent), [true, false, true])
  assert.deepEqual(throughput([51, 52]).map((e) => e.silent), [false, false, false])
  console.log("no reading is not a reading of zero")
}

// The list kept from an earlier page stands in until the first live one, and
// is no push: a machine offline in it had a hole in its line for ten minutes.
{
  speedHistory.length = 0
  const t0 = Date.now()
  sampleCached([live(61, 5), { ...live(62, 5), online: false }])
  assert.deepEqual(throughput([61]).map((e) => e.rx), [5])
  sample([live(61, 6), live(62, 6)], t0 + 10)
  sample([live(61, 7), live(62, 7)], t0 + 2_010)
  assert.deepEqual(throughput([62]).map((e) => [e.rx, e.silent]), [[6, false], [7, false]])
  // Nor does it join what the page has already.
  sampleCached([live(61, 1)])
  assert.equal(speedHistory.length, 2)
  console.log("a cached list is not a push")
}

// A page opened again in the same tab takes the line up where the last one left
// it: it was drawn anew each time, a second and a half after everything else.
{
  speedHistory.length = 0
  const t0 = Date.now()
  for (let i = 300; i > 0; i--) sample([live(71, i + 0.4), live(72, 5)], t0 - i * 2_000)
  const before = throughput([71]).map((e) => ({ ...e, rx: Math.round(e.rx) }))
  const kept: unknown = JSON.parse(JSON.stringify(packLine((id) => id !== 72)))
  speedHistory.length = 0
  sampleCached([live(71, 9), live(72, 5)], kept)
  assert.deepEqual(throughput([71]).slice(0, -1), before)
  assert.equal(throughput([71]).at(-1)!.rx, 9, "数字是和它一起存的列表的")
  assert.ok(throughput([72]).slice(0, -1).every((e) => e.silent), "没有公开的节点不留")
  // It says nothing of the list kept beside it, which is no push.
  assert.equal(packLine(() => true)!.at.length, 300)
  // Whole, it is not asked for again.
  let asked = 0
  globalThis.fetch = (async () => {
    asked++
    return { ok: true, status: 200, json: async () => ({ metrics: [] }) }
  }) as unknown as typeof fetch
  await backfill([71], Date.now() - SPEED_WINDOW, Date.now())
  assert.equal(asked, 0)
  // And the first push takes the place of that list, as without it.
  sample([live(71, 4)])
  assert.deepEqual([speedHistory.length, throughput([71]).at(-1)!.rx, throughput([71]).at(-2)!.rx], [301, 4, 1])
  // A machine that list had not -- the operator's unlisted one, one made public
  // since -- would come on the line as a step up: it starts anew, to be filled with it.
  speedHistory.length = 0
  sampleCached([live(71, 9)], kept)
  sample([live(71, 4), live(73, 8)])
  assert.deepEqual(throughput([71, 73]).map((e) => e.rx), [12])
  // One that was in it, and has only come online, is no such thing.
  speedHistory.length = 0
  sampleCached([live(71, 9), { ...live(73, 8), online: false }], kept)
  sample([live(71, 4), live(73, 8)])
  assert.equal(speedHistory.length, 301)

  // Too old, of a clock since set back, or not a line at all: left out.
  speedHistory.length = 0
  sampleCached([live(71, 9)], { at: [t0 - SPEED_KEPT - 60_000, t0 + 60_000], of: [[71, [1, 1], [1, 1]]] })
  assert.deepEqual(throughput([71]).map((e) => e.rx), [9])
  for (const none of [null, undefined, 7, "x", {}, { at: 7 }, { at: [t0], of: 7 }, { at: [t0], of: [7] }, { at: [t0], of: [[71]] }]) {
    speedHistory.length = 0
    sampleCached([live(71, 9)], none)
    assert.equal(throughput([71]).at(-1)!.rx, 9, JSON.stringify(none))
    assert.ok(throughput([71]).slice(0, -1).every((e) => e.silent), JSON.stringify(none))
  }
  speedHistory.length = 0
  assert.equal(packLine(() => true), null)
  // Past 48 nodes the hub is not asked for the minutes before, and what is kept is all there is.
  sample(Array.from({ length: 60 }, (_, i) => live(i + 100, 1)))
  assert.equal(packLine(() => true)!.of.length, 60)
  speedHistory.length = 0
  sample(Array.from({ length: 201 }, (_, i) => live(i + 100, 1)))
  assert.equal(packLine(() => true), null, "再多就不留：离开页面时要写一兆")
  assert.equal(packLine((id) => id < 110)!.of.length, 10)
  console.log("a reload keeps the line")
}

// The minutes the line lacks and the strips on the cards are of the same hour:
// asked for apart, nine machines took 27 queries, and the line came last.
{
  speedHistory.length = 0
  const now = Date.now()
  const started: string[] = []
  const gates: (() => void)[] = []
  const hour = { step: 60, metrics: [{ ts: Math.floor(now / 1000) - 330, net_rx: 3, net_tx: 1 }], ping: [{ task_id: 1, ts: 1, latency: 9 }], probes: { 1: "x" } }
  let refused = ""
  globalThis.fetch = (async (url: string) => {
    started.push(url.replace("/api/nodes/", "").replace("/metrics?hours=1&points=60", "").replace("&series=", " "))
    await new Promise<void>((r) => gates.push(r))
    if (refused && url.includes(refused)) return { ok: false, status: 404, headers: new Headers(), text: async () => "" }
    return { ok: true, status: 200, json: async () => hour }
  }) as unknown as typeof fetch
  const release = async (n: number) => {
    while (gates.length < n) await new Promise((r) => setTimeout(r, 1))
    for (let i = 0; i < n; i++) gates.shift()!()
  }
  const got: [number, unknown][] = []
  shareFill({ due: (id) => id !== 83, take: (id, answer) => void got.push([id, answer]) })
  const filled = backfill([81, 82, 83, 84, 85], now - 600_000, now)
  assert.equal(joinFill(85), true, "卡片在屏幕上，这一台先问")
  assert.equal(joinFill(83), false, "这一台的延迟条不用问，曲线照问")
  assert.equal(joinFill(99), false)
  await release(2)
  await release(2)
  await release(1)
  await filled
  assert.deepEqual(started, ["81", "82", "85", "83 metrics", "84"])
  assert.deepEqual(got.map(([id]) => id).sort(), [81, 82, 84, 85])
  assert.deepEqual(got[0][1], hour)
  assert.equal(joinFill(81), false, "问完了")
  assert.equal(throughput([81, 82, 83, 84, 85])[0].rx, 15)

  // One that fails leaves the line as it was; the strips that did come stay.
  speedHistory.length = started.length = got.length = 0
  refused = "/87/"
  const some = backfill([86, 87], now - 600_000, now)
  await release(2)
  await some
  assert.deepEqual(got.sort(([a], [b]) => a - b), [[86, hour], [87, null]])
  assert.equal(speedHistory.length, 0)

  // Scrolled past, a card waits for its strip no longer: its query goes back
  // among the line's own, or those of the cards now in view come after it.
  started.length = 0
  refused = ""
  const past = backfill([91, 92, 93, 94], now - 600_000, now)
  joinFill(94)
  leaveFill(94)
  joinFill(93)
  leaveFill(99)
  for (let i = 0; i < 2; i++) await release(2)
  await past
  assert.deepEqual(started, ["91", "92", "93", "94"])

  // Once one has failed the line has no use for the rest: of those only the
  // strips some card waits for are still asked for. And while they are, no other
  // fill starts, which asked for the same all over again.
  speedHistory.length = started.length = 0
  refused = "/95/"
  const broke = backfill([95, 96, 97, 98], now - 600_000, now)
  joinFill(98)
  await release(2)
  const after = backfill([96, 97, 98], now - 600_000, now)
  await release(1)
  assert.deepEqual(started.slice(0, 3), ["95", "96", "98"])
  await release(2)
  await release(1)
  await Promise.all([broke, after])
  assert.deepEqual(started.slice(3), ["96", "97", "98"])

  // Of a longer stretch the strips are not, and without strips there is nothing to share.
  refused = ""
  for (const [share, from] of [[true, now - 2 * 3_600_000 + 60_000], [false, now - 600_000]] as const) {
    started.length = got.length = 0
    if (!share) shareFill(null)
    const alone = backfill([share ? 88 : 89], from, now)
    assert.equal(joinFill(share ? 88 : 89), false)
    await release(1)
    await alone
    assert.ok(started[0].includes("metrics"), started[0])
    assert.equal(got.length, 0)
  }
  console.log("the line and the strips share a query")
}

// With no list to be had, nothing is on its way, until one comes after all.
{
  let told = 0
  const off = onFill(() => told++)
  assert.equal(isFilling(), false)
  noList()
  assert.equal(told, 0, "nothing was expected")
  off()
}

// The overview says that the history is on its way, and draws it as it arrives:
// it waited for the next push, up to two seconds after the last answer.
{
  speedHistory.length = 0
  const now = Date.now()
  const told: [boolean, number][] = []
  const turn = fillTurn()
  const off = onFill(() => told.push([isFilling(), speedHistory.length]))
  globalThis.fetch = (async () => ({ ok: true, status: 200, json: async () => ({ step: 60, metrics: [{ ts: Math.floor(now / 1000) - 330, net_rx: 1, net_tx: 1 }] }) })) as unknown as typeof fetch
  await backfill([41], now - 600_000, now)
  assert.deepEqual(told, [[true, 0], [false, 1]], "told as it starts, and once the line holds what came")
  // One that fails ends too.
  globalThis.fetch = (async () => ({ ok: false, status: 403, headers: new Headers(), text: async () => "" })) as unknown as typeof fetch
  await backfill([42], now - 600_000, now)
  assert.deepEqual(told.slice(2), [[true, 1], [false, 1]])
  off()
  await backfill([43], now - 600_000, now)
  assert.equal(told.length, 4)
  // Counted, for a watcher that comes after one has ended.
  assert.equal(fillTurn(), turn + 6)
  {
    // Back on the page, the strips due wait for the list, and come with the line's
    // minutes: apart, each card near the screen asked for its hour twice.
    const joined: [boolean, boolean][] = []
    const off = onFill(() => joined.push([isFilling(), joinFill(44)]))
    globalThis.fetch = (async () => ({ ok: true, status: 200, json: async () => ({ step: 60, metrics: [] }) })) as unknown as typeof fetch
    expectFill()
    assert.equal(joinFill(44), false, "没有延迟条要问，不用等")
    shareFill({ due: () => true, take: () => {} })
    assert.deepEqual([isFilling(), joinFill(44)], [true, true])
    await backfill([44], now - 600_000, now)
    assert.deepEqual(joined, [[true, true], [false, false]], "一开始问就能搭上，问完了就不用再等")
    // Where the line lacks nothing, they are told so, and ask for themselves.
    joined.length = 0
    expectFill()
    await backfill([44], now - 600_000, now + 1_000)
    assert.deepEqual(joined, [[false, false]])
    // Nor do they wait for a list that is not to be had.
    joined.length = 0
    expectFill()
    noList()
    assert.deepEqual(joined, [[false, false]])
    shareFill(null)
    off()
  }
  // More nodes than it asks for: nothing is on its way.
  let asked = 0
  globalThis.fetch = (async () => {
    asked++
    return { ok: true, status: 200, json: async () => ({ step: 60, metrics: [] }) }
  }) as unknown as typeof fetch
  for (const [nodes, queries] of [[49, 0], [48, 48]]) {
    asked = 0
    speedHistory.length = 0
    await backfill(Array.from({ length: nodes }, (_, i) => i + 100), now - 600_000, now)
    assert.deepEqual([isFilling(), asked], [false, queries], `${nodes} 台`)
  }
  console.log("a fill says when it starts and ends")
}

// A clock set back leaves entries dated in the future at the front, where they
// kept every later one from being trimmed.
{
  speedHistory.length = 0
  const t0 = 2_000_000_000_000
  sample([node], t0)
  for (let i = 0; i < 3; i++) sample([node], t0 - 3_600_000 + i * 2_000)
  assert.deepEqual(speedHistory.map((e) => e.at - t0), [-3_600_000, -3_598_000, -3_596_000])
  console.log("a clock set back does not hold up the line")
}

// With the stream refused by a proxy, every poll finds a gap behind it. A hub
// that has no history for it is asked once, not on every poll.
{
  speedHistory.length = 0
  let asked = 0
  globalThis.fetch = (async () => {
    asked++
    return { ok: true, status: 200, json: async () => ({ metrics: [] }) }
  }) as unknown as typeof fetch
  const t0 = Date.now()
  for (let i = 0; i < 6; i++) {
    const now = t0 + i * 5_000
    await backfill([11, 12], now - 600_000, now)
    sample([node], now)
  }
  assert.equal(asked, 2, "one round for two nodes")
  // Another minute lost is another round.
  await backfill([11, 12], t0 - 500_000, t0 + 100_000)
  assert.equal(asked, 4)
  console.log("an unfillable gap is asked for once")
}

// What one page has asked for the next one in the tab does not: the hub's newest
// minute is up to a minute and a half old as a page opens, and that gap was asked
// after again, on all the machines, by every other reload.
{
  const asked: string[] = []
  const t0 = Date.now()
  globalThis.fetch = (async (url: string) => {
    asked.push(url)
    return { ok: true, status: 200, json: async () => ({ step: 60, metrics: Array.from({ length: 11 }, (_, i) => ({ ts: Math.floor(t0 / 1000) - 110 - i * 60, net_rx: 1, net_tx: 1 })) }) }
  }) as unknown as typeof fetch
  const page = async (n: number) => (await import("./api.ts" + `?page${n}`)) as typeof import("./api.ts")
  const nodes = [live(75, 1), live(76, 1)]
  const one = await page(1)
  one.push(nodes, true, t0)
  while (one.isFilling()) await new Promise((r) => setTimeout(r, 1))
  assert.equal(asked.length, 2)
  assert.ok(one.widestGap(t0 - SPEED_WINDOW, t0) > 60_000)
  type Line = { of: [id: number][]; filled?: { key: string } }
  const line = (open: (id: number) => boolean): Line => JSON.parse(JSON.stringify(one.packLine(open)))
  const two = await page(2)
  two.sampleCached(nodes, line(() => true))
  two.push(nodes, true, t0 + 3_000)
  await new Promise((r) => setTimeout(r, 5))
  assert.equal(asked.length, 2, "上一页问过的不再问")
  // Which it keeps for the one after it. With a machine that is not public among
  // them nothing is said of what was asked, nor of that one.
  assert.equal((two.packLine(() => true) as unknown as Line).filled!.key, "75,76")
  const without = line((id) => id !== 76)
  assert.deepEqual([without.of.map(([id]) => id), without.filled], [[75], undefined])
  // Another machine, or a time still to come, and it is asked for after all.
  const three = await page(3)
  three.sampleCached([...nodes, live(77, 1)], line(() => true))
  three.push([...nodes, live(77, 1)], true, t0 + 3_000)
  while (three.isFilling()) await new Promise((r) => setTimeout(r, 1))
  assert.equal(asked.length, 5)
  const four = await page(4)
  four.sampleCached(nodes, { at: [], of: [], filled: { key: "75,76", to: t0 + 3_600_000 } })
  four.push(nodes, true, t0)
  while (four.isFilling()) await new Promise((r) => setTimeout(r, 1))
  assert.equal(asked.length, 7)
  for (const filled of [7, null, {}, { key: 7, to: 1 }, { key: "75,76" }]) {
    four.speedHistory.length = 0
    four.sampleCached(nodes, { at: [], of: [], filled })
  }
  console.log("the next page asks for nothing again")
}

// A push fills the line where it lacks minutes that can now be had: after a gap,
// and where a clock set back took them away, a minute after a failure that may
// pass, and once a machine whose history was refused has gone from the list.
{
  let status = 200
  let refused = 0
  let asked: number[] = []
  let now = Date.now()
  const clock = Date.now
  Date.now = () => now
  globalThis.fetch = (async (url: string) => {
    const id = Number(/nodes\/(\d+)/.exec(url)![1])
    asked.push(id)
    const code = id === refused ? 404 : status
    return { ok: code === 200, status: code, headers: new Headers(), text: async () => "", json: async () => ({ step: 60, metrics: Array.from({ length: 11 }, (_, i) => ({ ts: Math.floor(now / 1000) - 60 - i * 60, net_rx: 1, net_tx: 1 })) }) }
  }) as unknown as typeof fetch
  const { packLine, push, speedHistory, isFilling } = (await import("./api.ts" + "?push")) as typeof import("./api.ts")
  const pushed = async (nodes: Node[], gap = false) => {
    asked = []
    push(nodes, gap, now)
    while (isFilling()) await new Promise((r) => setTimeout(r, 1))
    now += 2_000
    return asked.sort()
  }
  const [a, b] = [live(61, 1), live(62, 1)]
  assert.deepEqual(await pushed([a, b], true), [61, 62])
  assert.ok(speedHistory.length > 10)
  assert.deepEqual(await pushed([a, b]), [], "没有断过，不问")
  now -= 3_600_000
  assert.deepEqual(await pushed([a, b]), [61, 62], "时钟拨回一小时")
  assert.ok(speedHistory.length > 10 && speedHistory.every((e) => e.at <= now))

  // The hub out for a moment as the page opened: the line stayed empty for as long as the stream held.
  speedHistory.length = 0
  status = 502
  now += 700_000
  assert.ok((await pushed([a, b], true)).length > 0)
  status = 200
  assert.deepEqual(await pushed([a, b]), [], "一分钟后再试")
  assert.deepEqual(await pushed([a]), [], "少了一台也等满一分钟")
  now += 60_000
  assert.deepEqual(await pushed([a, b]), [61, 62])
  assert.ok(speedHistory.length > 10)

  // One deleted between the list and the query for it.
  speedHistory.length = 0
  now += 700_000
  refused = 62
  assert.deepEqual(await pushed([a, b], true), [61, 62])
  assert.equal(speedHistory.length, 1)
  now += 120_000
  assert.deepEqual(await pushed([a, b]), [], "还在列表里，再问也一样")
  assert.deepEqual(await pushed([a]), [61])
  assert.ok(speedHistory.length > 8)
  assert.deepEqual(await pushed([a]), [])

  // The next page is not told that those were asked for whom the hub refused; answered
  // since, they are, and their leaving the list is no reason to ask again.
  type Line = { filled?: { key: string } } | null
  now += 700_000
  await pushed([a, b], true)
  assert.equal((packLine(() => true) as Line)!.filled, undefined)
  refused = 0
  now += 700_000
  assert.deepEqual(await pushed([a, b], true), [61, 62])
  assert.equal((packLine(() => true) as Line)!.filled!.key, "61,62")
  assert.deepEqual(await pushed([a]), [], "上次拒绝过的，这次答了就不再算")

  // Pushes that come while the round is being tried again do not have it tried once more as it ends.
  now += 700_000
  status = 502
  await pushed([a, b], true)
  now += 60_000
  asked = []
  for (let i = 0; i < 5; i++) push([a, b], false, (now += 2_000))
  while (isFilling()) await new Promise((r) => setTimeout(r, 1))
  assert.deepEqual(asked.sort(), [61, 62])
  Date.now = clock
  console.log("a push fills what the line lacks")
}

// The line is of whoever reported in each of its minutes, one gone since as well: with
// the page opened as the hub had just begun again, and every machine still to come
// back, nobody was asked for, and the first of them back then stood for all.
{
  let asked: number[] = []
  globalThis.fetch = (async (url: string) => {
    asked.push(Number(/nodes\/(\d+)/.exec(url)![1]))
    return { ok: true, status: 200, headers: new Headers(), text: async () => "", json: async () => ({ step: 60, metrics: Array.from({ length: 11 }, (_, i) => ({ ts: Math.floor(Date.now() / 1000) - 60 - i * 60, net_rx: 1, net_tx: 1 })) }) }
  }) as unknown as typeof fetch
  const off = (id: number, last_seen_ago?: number | null) => ({ ...live(id, 1), online: false, metrics: null, last_seen: last_seen_ago === null ? 0 : 1, last_seen_ago }) as Node
  const { push, speedHistory, isFilling } = (await import("./api.ts" + "?gone")) as typeof import("./api.ts")
  const pushed = async (nodes: Node[], gap = false) => {
    asked = []
    push(nodes, gap)
    while (isFilling()) await new Promise((r) => setTimeout(r, 1))
    return asked.sort((a, b) => a - b)
  }
  assert.deepEqual(await pushed([off(61, 20), off(62, 600), off(63, 700), off(64, 86_400), off(65, null), off(66)], true), [61, 62], "十分钟内还在的才问")
  assert.ok(speedHistory.length > 10 && speedHistory[3].speeds.size === 2)
  assert.deepEqual(await pushed([live(61, 1), live(62, 1), off(63, 730)]), [], "都回来了，不必再问")

  // Those gone are no reason to go without the others', with too many to ask for them all.
  speedHistory.length = 0
  const many = Array.from({ length: 47 }, (_, i) => live(100 + i, 1))
  assert.equal((await pushed([...many, off(61, 20)], true)).length, 48)
  speedHistory.length = 0
  assert.deepEqual(await pushed([...many, off(61, 20), off(62, 20)], true), many.map((n) => n.id))
  speedHistory.length = 0
  assert.deepEqual(await pushed([...many, live(61, 1), live(62, 1)], true), [], "多于 48 台在线的不问")
  // Where most are gone, as of a hub just begun again, they will be back: nothing of the few there are.
  speedHistory.length = 0
  assert.deepEqual(await pushed([...many.map((n) => off(n.id, 20)), live(61, 1), live(62, 1)], true), [], "大半还没回来，不拿先回来的几台当全部")
  console.log("the line has those gone within it as well")
}

// The hub is through with another minute while the fill is under way: those asked for
// after it have one more than those before, and their sum alone was a dip that never
// happened. One silent of its own accord, as a machine just gone, takes none from the rest.
{
  const clock = Date.now
  const minute = Math.floor(clock() / 60_000) * 60
  /** Seconds into the minute under way, at which the page opens, and how many go by with each answer. */
  let [opened, each] = [45, 0]
  let page = 0
  /** How far (s) from the middle of its minute each reading stands on the line. */
  let late = 0
  /** How many machines are in each of the last three minutes, their answers coming in this order, each with how many minutes ago its last was. */
  const parts = async (...silent: [id: number, minutes: number][]) => {
    const { push, speedHistory, isFilling } = (await import("./api.ts" + `?minute${page++}`)) as typeof import("./api.ts")
    let now = (minute + opened) * 1000
    Date.now = () => now
    globalThis.fetch = (async (url: string) => {
      const at = silent.findIndex(([id]) => url.includes(`/nodes/${id}/`))
      await new Promise((r) => setTimeout(r, 20 * at))
      now += each * 1000
      return { ok: true, status: 200, headers: new Headers(), text: async () => "", json: async () => ({ step: 60, metrics: silent[at][1] > 12 ? null : Array.from({ length: 12 }, (_, i) => ({ ts: minute - 60 * (12 - i), net_rx: 1, net_tx: 1 })).slice(0, 13 - silent[at][1]) }) }
    }) as unknown as typeof fetch
    push(silent.map(([id]) => live(id, 1)), true)
    while (isFilling()) await new Promise((r) => setTimeout(r, 1))
    late = speedHistory.length && ((speedHistory[0].at / 1000 + 30) % 60)
    return [1, 2, 3].map((ago) => speedHistory.find((e) => e.at === (minute - 60 * ago + 30 + late) * 1000)?.speeds.size)
  }
  assert.deepEqual(await parts([61, 1], [62, 1], [63, 1]), [3, 3, 3])
  assert.deepEqual(await parts([61, 2], [62, 1], [63, 1]), [undefined, 3, 3], "先答的还没有这一分钟")
  assert.deepEqual(await parts([61, 1], [62, 2], [63, 1]), [2, 3, 3], "中间一台自己停了")
  assert.deepEqual(await parts([61, 9], [62, 1], [63, 1]), [2, 2, 2], "最先答的早就停了")
  assert.deepEqual(await parts([61, 13], [62, 1], [63, 1]), [2, 2, 2], "最先答的一分钟也没有")
  each = 60
  assert.deepEqual(await parts([61, 3], [62, 2], [63, 1]), [undefined, undefined, 3], "取了三分钟，先答的差两分钟")
  // Three seconds slow, as told by the last minute the line does have.
  ;[opened, each] = [32, 0]
  assert.deepEqual([await parts([61, 2], [62, 1], [63, 1]), late], [[undefined, 3, 3], 3])
  Date.now = clock
  console.log("a minute not all of them were asked for is left out")
}

// One machine whose history does not come leaves the others' of no use. Asked for in
// their midst, it had all 47 asked for again each minute; it is asked first, and once.
// Left unanswered through every try, it is not asked for again until the stream has broken:
// it held one of the two places for two minutes in three, and a chart opened then waited.
{
  const timer = globalThis.setTimeout
  globalThis.setTimeout = ((fn: () => void, ms = 0) => timer(fn, ms / 100)) as typeof setTimeout
  const clock = Date.now
  let now = Date.now()
  Date.now = () => now
  let asked: number[] = []
  let how: 200 | 500 | "断线" | "不回应" = 200
  let held: Promise<void> | null = null
  globalThis.fetch = (async (url: string) => {
    const id = Number(/nodes\/(\d+)/.exec(url)![1])
    asked.push(id)
    await ((id === 66 && held) || new Promise((r) => timer(r, 1)))
    if (id === 66 && how === "断线") throw new TypeError("Failed to fetch")
    if (id === 66 && how === "不回应") throw new DOMException("signal timed out", "TimeoutError")
    const status = id === 66 ? how : 200
    return { ok: status === 200, status, headers: new Headers(), text: async () => "", json: async () => ({ step: 60, metrics: Array.from({ length: 11 }, (_, i) => ({ ts: Math.floor(now / 1000) - 60 - i * 60, net_rx: 1, net_tx: 1 })) }) }
  }) as unknown as typeof fetch
  const ids = [61, 62, 63, 64, 65, 66]
  for (const what of [500, "断线", "不回应"] as const) {
    const { push, isFilling, speedHistory } = (await import("./api.ts" + `?stuck${what}`)) as typeof import("./api.ts")
    /** A minute of pushes, and what they had asked for. */
    const minute = async (gap = false) => {
      asked = []
      for (let i = 0; i < 31; i++) {
        push(ids.map((id) => live(id, 1)), gap && !i, now)
        while (isFilling()) await new Promise((r) => timer(r, 1))
        now += 2_000
      }
      return asked
    }
    how = what
    assert.deepEqual([...new Set(await minute(true))], ids)
    const again = await minute()
    if (what === "不回应") assert.deepEqual(again, [], "每一次都没有回应，就不再问")
    else assert.ok(again[0] === 66 && again.length <= 2, `${what}：${again}`)
    how = 200
    assert.deepEqual((await minute(what === "不回应")).sort(), ids, `${what}：好了就都问`)
    assert.ok(speedHistory.length > 31 * 3 + 5, `${what}`)
  }
  // Nor again as it is given up on, for the pushes that came meanwhile: they lack nothing but what it does.
  {
    const { push, isFilling } = (await import("./api.ts" + "?held")) as typeof import("./api.ts")
    const all = ids.map((id) => live(id, 1))
    how = 500
    push(all, true, now)
    while (isFilling()) await new Promise((r) => timer(r, 1))
    let release = () => {}
    held = new Promise((r) => (release = r))
    how = "不回应"
    asked = []
    for (let i = 0; i < 75; i++) push(all, false, (now += 2_000))
    held = null
    release()
    while (isFilling()) await new Promise((r) => timer(r, 1))
    assert.deepEqual(asked.filter((id) => id !== 66), ids.slice(0, 5))
    assert.equal(asked[0], 66)
  }
  // Lost on a poor line only the once, it has all its tries again the next time.
  const { backfill } = (await import("./api.ts" + "?stuck")) as typeof import("./api.ts")
  how = 500
  await backfill(ids, now - 600_000, now)
  how = 200
  await backfill(ids, now - 600_000, (now += 60_000))
  how = "断线"
  asked = []
  await backfill(ids, now - 500_000, (now += 100_000))
  assert.equal(asked.filter((id) => id === 66).length, 5)
  Date.now = clock
  globalThis.setTimeout = timer
  console.log("one that does not answer is asked first, and alone")
}

// A page of a proxy's own in place of the history is no refusal of the hub's: the line
// went without until that machine left the list, or ten minutes of pushes had drawn it.
{
  const clock = Date.now
  let now = Date.now()
  Date.now = () => now
  let html = true
  let asked = 0
  globalThis.fetch = (async () => {
    asked++
    return { ok: true, status: 200, json: async () => (html ? JSON.parse("<html>") : { step: 60, metrics: Array.from({ length: 12 }, (_, i) => ({ ts: Math.floor(now / 1000) - 60 - i * 60, net_rx: 1, net_tx: 1 })) }) }
  }) as unknown as typeof fetch
  const { push, speedHistory, isFilling } = (await import("./api.ts" + "?html")) as typeof import("./api.ts")
  const pushed = async (gap = false) => {
    push([live(78, 1)], gap, now)
    while (isFilling()) await new Promise((r) => setTimeout(r, 1))
    now += 2_000
  }
  await pushed(true)
  assert.deepEqual([asked, speedHistory.length], [1, 1])
  html = false
  for (let i = 0; i < 31; i++) await pushed()
  assert.equal(asked, 2, "一分钟后再问一次")
  assert.ok(speedHistory.length > 31 + 8)
  Date.now = clock
  console.log("a proxy's page is no refusal")
}

// Two queries the hub leaves unanswered held both places for as long as they are tried, two
// minutes each. A chart someone has opened takes one after a few seconds; what it takes the
// place of is asked for again behind it, and there are never more than two at once.
{
  const timer = globalThis.setTimeout
  globalThis.setTimeout = ((fn: () => void, ms = 0) => timer(fn, ms / 100)) as typeof setTimeout
  let hangs = true
  let under = 0
  let most = 0
  const asked: string[] = []
  globalThis.fetch = (async (url: string, { signal }: RequestInit) => {
    asked.push(url.replace("/api/", ""))
    most = Math.max(most, ++under)
    // What is asked for from here on is answered.
    if (url.includes("chart")) hangs = false
    try {
      if (hangs || url.includes("slow")) await new Promise((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason)))
      return { ok: true, status: 200, json: async () => url }
    } finally {
      under--
    }
  }) as unknown as typeof fetch
  const { history } = (await import("./api.ts" + "?overtake")) as typeof import("./api.ts")
  const strip = history("/strip")
  const fill = history("/fill", { rank: "low" })
  const more = history("/more")
  const charts = Promise.all([history("/chart1", { rank: "high" }), history("/chart2", { rank: "high" })])
  assert.equal(await Promise.race([charts.then(() => "到了"), new Promise((r) => timer(() => r("还在等"), 1_000))]), "到了")
  // What was given up for it has its answer in the end. The other keeps its place, as one was enough.
  assert.deepEqual(await Promise.race([Promise.all([strip, more]), new Promise((r) => timer(() => r("还在等"), 1_000))]), ["/api/strip", "/api/more"])
  assert.deepEqual([most, asked], [2, ["strip", "fill", "chart1", "chart2", "more", "strip"]])
  assert.equal(await Promise.race([fill, new Promise((r) => timer(() => r("还占着"), 20))]), "还占着")
  // Never that of another chart, first though it be. What still hangs as this ends is no one's failure.
  const left = () => {}
  history("/slow", { rank: "high" }).catch(left)
  await history("/chart3", { rank: "high" })
  await fill
  await new Promise((r) => timer(r, 2))
  history("/slowfill", { rank: "low" }).catch(left)
  await history("/chart4", { rank: "high" })
  await new Promise((r) => timer(r, 2))
  assert.deepEqual([most, asked.slice(6)], [2, ["slow", "chart3", "fill", "slowfill", "chart4", "slowfill"]])
  // One that has gone unanswered through a whole try has failed, rather than be tried from the start again.
  const clock = performance.now
  const over = history("/slowstrip")
  const lapsed = assert.rejects(over, { status: 0, dropped: false })
  await history("/chart5", { rank: "high" })
  await new Promise((r) => timer(r, 2))
  performance.now = () => clock.call(performance) + 21_000
  await history("/chart6", { rank: "high" })
  performance.now = clock
  await lapsed
  assert.equal(most, 2)
  globalThis.setTimeout = timer
  console.log("a chart does not wait for two that hang")
}

// The stream need not break where the time does: a machine asleep for five minutes,
// or its clock set ahead, goes on with the next push, and the line had a hole.
{
  let asked = 0
  let now = Date.now()
  const clock = Date.now
  Date.now = () => now
  globalThis.fetch = (async () => {
    asked++
    return { ok: true, status: 200, json: async () => ({ step: 60, metrics: Array.from({ length: 12 }, (_, i) => ({ ts: Math.floor(now / 1000) - 60 - i * 60, net_rx: 1, net_tx: 1 })) }) }
  }) as unknown as typeof fetch
  const { push, widestGap, isFilling } = (await import("./api.ts" + "?asleep")) as typeof import("./api.ts")
  const pushed = async (gap = false) => {
    asked = 0
    push([live(71, 1)], gap, now)
    while (isFilling()) await new Promise((r) => setTimeout(r, 1))
    return asked
  }
  assert.equal(await pushed(true), 1)
  for (const [ahead, why] of [[300_000, "睡了五分钟"], [3_600_000, "时钟拨快一小时"]] as const) {
    now += ahead
    assert.equal(await pushed(), 1, why)
    // A bucket within half a minute of a push is left out: a minute and a half apart at most.
    assert.ok(widestGap(now - SPEED_WINDOW, now) <= 90_000, why)
    now += 2_000
    assert.equal(await pushed(), 0)
  }
  Date.now = clock
  console.log("a push after a sleep fills the hole")
}

// Asleep while the line was being filled, it has nothing left on it that is still in the window, and that is a gap as well.
{
  const clock = Date.now
  let now = Date.now()
  Date.now = () => now
  let release = () => {}
  let asked = 0
  globalThis.fetch = (async () => {
    asked++
    const at = now
    await new Promise<void>((r) => (release = r))
    return { ok: true, status: 200, json: async () => ({ step: 60, metrics: Array.from({ length: 12 }, (_, i) => ({ ts: Math.floor(at / 1000) - 60 - i * 60, net_rx: 1, net_tx: 1 })) }) }
  }) as unknown as typeof fetch
  const { push, speedHistory, isFilling } = (await import("./api.ts" + "?fillasleep")) as typeof import("./api.ts")
  push([live(71, 1)], true, now)
  await new Promise((r) => setTimeout(r, 5))
  now += 15 * 60_000
  release()
  while (isFilling()) await new Promise((r) => setTimeout(r, 1))
  assert.deepEqual([asked, speedHistory.length], [1, 0])
  push([live(71, 1)], false, now)
  await new Promise((r) => setTimeout(r, 5))
  release()
  while (isFilling()) await new Promise((r) => setTimeout(r, 1))
  assert.equal(asked, 2)
  assert.ok(speedHistory.length > 8)
  Date.now = clock
  console.log("a sleep in the middle of a fill is a gap too")
}

// Away for two minutes and some, at any second of the minute: the hub's last minute is
// up to a minute and a half old, and the one before it began before the page was left.
// Left out for being near the last push, it had a dashed stretch stand there for ten minutes.
{
  const clock = Date.now
  let hub = clock()
  /** How far the hub's clock is behind the browser's: less than the five seconds that count as none (clock.ts). */
  let slow = 0
  Date.now = () => hub
  globalThis.fetch = (async () => ({ ok: true, status: 200, json: async () => ({ step: 60, metrics: Array.from({ length: 13 }, (_, i) => ({ ts: (Math.floor((hub - slow - 30_000) / 60_000) - 1 - i) * 60, net_rx: 1, net_tx: 1 })) }) })) as unknown as typeof fetch
  const { backfill, sample, speedHistory, widestGap } = (await import("./api.ts" + "?away")) as typeof import("./api.ts")
  let t0 = Math.floor(hub / 60_000) * 60_000
  for (slow of [0, 1_000, 4_900, -4_900]) for (const away of [121, 125, 130, 140, 190]) for (let s = 0; s < 60; s += 1.5) {
    t0 += 20 * 60_000
    speedHistory.length = 0
    const left = t0 + s * 1000
    for (let at = left - 600_000; at <= left; at += 2_000) sample([live(1, 1)], at)
    hub = left + away * 1000
    sample([live(1, 1)], hub)
    await backfill([1], hub - SPEED_KEPT, hub)
    // As far apart as wake.ts draws a line.
    assert.ok(widestGap(left - 1_000, hub + 1) < 120_000, `hub 慢 ${slow} 毫秒，离开 ${away} 秒，第 ${s} 秒走的：空 ${widestGap(left - 1_000, hub + 1) / 1000} 秒`)
  }
  slow = 0
  // But no second reading of a moment there is one of: the hub's, a second after the last push, bent the line there.
  speedHistory.length = 0
  hub = (t0 += 20 * 60_000) + 200_000
  for (let at = t0 - 59_000; at <= t0 + 29_000; at += 2_000) sample([live(1, 1)], at)
  sample([live(1, 1)], hub)
  await backfill([1], hub - SPEED_KEPT, hub)
  assert.deepEqual(speedHistory.map(({ at }) => (at - t0) / 1000).filter((s) => s > 20), [21, 23, 25, 27, 29, 90, 200])
  // Nor any where the page was hidden for less than a minute, between two pushes close on either side.
  speedHistory.length = 0
  hub = (t0 += 20 * 60_000) + 200_000
  for (let at = t0 - 59_000; at <= hub; at += 2_000) if (at <= t0 + 11_000 || at >= t0 + 55_000) sample([live(1, 1)], at)
  await backfill([1], hub - SPEED_KEPT, hub)
  assert.deepEqual(speedHistory.map(({ at }) => (at - t0) / 1000).filter((s) => s > 8 && s < 58), [9, 11, 55, 57])
  assert.ok(speedHistory[0].at < t0 - 400_000, "前面缺的补上了")
  Date.now = clock
  console.log("two minutes away leave no hole")
}

// The hub's stamps are placed on the browser's clock.
{
  speedHistory.length = 0
  const now = Date.now()
  const hub = Math.floor(now / 1000) - 3_600
  learnClock([{ last_seen: hub, last_seen_ago: 0 }])
  globalThis.fetch = (async () => ({ ok: true, status: 200, json: async () => ({ step: 60, metrics: [{ ts: hub - 330, net_rx: 1, net_tx: 1 }] }) })) as unknown as typeof fetch
  await backfill([21], now - 600_000, now)
  assert.equal(speedHistory.length, 1)
  assert.ok(Math.abs(speedHistory[0].at - (now - 300_000)) < 2_000)
  learnClock([{ last_seen: Math.floor(Date.now() / 1000), last_seen_ago: 0 }])
  console.log("the fill follows the hub's clock")
}

// The line reaches the left edge: the bucket before the window's start is kept
// as well, for the stretch between it and the first one inside.
{
  speedHistory.length = 0
  const now = Date.now()
  const ts = Math.floor((now - SPEED_WINDOW) / 1000) - 50
  globalThis.fetch = (async () => ({ ok: true, status: 200, json: async () => ({ step: 60, metrics: [0, 1, 2].map((i) => ({ ts: ts + i * 60, net_rx: i, net_tx: 0 })) }) })) as unknown as typeof fetch
  await backfill([31], now - SPEED_KEPT, now)
  sample([node], now)
  assert.deepEqual(throughput([31]).slice(0, 3).map((e) => e.rx), [0, 1, 2])
  assert.ok(speedHistory[0].at < now - SPEED_WINDOW && speedHistory[1].at > now - SPEED_WINDOW)
  const line = [{ at: 0, rx: 100, tx: 0 }, { at: 60, rx: 40, tx: 30 }, { at: 70, rx: 1, tx: 1 }]
  assert.deepEqual(lineFrom(line, 40), [{ at: 40, rx: 60, tx: 20 }, line[1], line[2]])
  assert.deepEqual(lineFrom(line, 60), line.slice(1))
  assert.deepEqual(lineFrom(line, -5), line)
  assert.deepEqual(lineFrom(line, 71), [])
  console.log("the line starts at the left edge")
}

// A round lost to a passing failure is asked again a minute on; one the hub
// refuses is not.
for (const [status, rounds] of [[502, 2], [403, 1]] as const) {
  speedHistory.length = 0
  let calls = 0
  globalThis.fetch = (async () => {
    calls++
    return { ok: false, status, headers: new Headers(), text: async () => "" }
  }) as unknown as typeof fetch
  const t0 = Date.now()
  for (let i = 0; i <= 12; i++) {
    const now = t0 + i * 5_000
    await backfill([status], now - 600_000, now)
    sample([node], now)
  }
  assert.equal(calls, rounds, `HTTP ${status}`)
}
console.log("a failed fill is tried again")

// A history query lost on the network is asked again at once, not left to the
// card's next round half a minute on: with three in ten dropped, nine cards
// took 30 to 60 seconds to fill.
{
  let calls = 0
  let drop = 2
  globalThis.fetch = (async () => {
    calls++
    if (drop-- > 0) throw new TypeError("Failed to fetch")
    return { ok: true, status: 200, json: async () => ({ ping: [] }) }
  }) as unknown as typeof fetch
  const t0 = Date.now()
  assert.deepEqual(await history("/dropped"), { ping: [] })
  assert.equal(calls, 3)
  assert.ok(Date.now() - t0 < 1500, `两次断线后 ${Date.now() - t0} ms 才读到`)

  // Down for good, it gives up within seconds and says so.
  calls = 0
  drop = Infinity
  const t1 = Date.now()
  await assert.rejects(history("/down"), { status: 0, message: "网络连接失败，稍后再试" })
  assert.equal(calls, 5)
  assert.ok(Date.now() - t1 < 6000, `断网 ${Date.now() - t1} ms 才报错`)

  // A card scrolled past in the meantime is let go of, not asked for again.
  calls = 0
  await assert.rejects(history("/left", { wanted: () => calls === 0 }), Unwanted)
  assert.equal(calls, 1)

  // What the hub refused stays refused; what timed out has had its tries.
  calls = 0
  globalThis.fetch = (async () => {
    calls++
    return { ok: false, status: 404, headers: new Headers(), text: async () => "" }
  }) as unknown as typeof fetch
  await assert.rejects(history("/gone"), { status: 404 })
  assert.equal(calls, 1)
  calls = 0
  globalThis.fetch = (async () => {
    calls++
    throw new DOMException("signal timed out", "TimeoutError")
  }) as unknown as typeof fetch
  await assert.rejects(history("/hung"), { status: 0 })
  assert.equal(calls, 7)
}
console.log("a history query dropped on the network is asked again at once")

// A line gone altogether is not a bad one: the queue rests until a query gets
// through, rather than each asking five times over, and fails as a whole when none does.
{
  let calls = 0
  let down = true
  let status = 200
  let running = 0
  let most = 0
  globalThis.fetch = (async () => {
    calls++
    most = Math.max(most, ++running)
    await new Promise((r) => setTimeout(r, 1))
    running--
    if (down) throw new TypeError("Failed to fetch")
    return { ok: status === 200, status, headers: new Headers(), json: async () => ({}), text: async () => "" }
  }) as unknown as typeof fetch
  const backAfter = (ms: number) => {
    down = true
    setTimeout(() => (down = false), ms)
  }
  const timer = globalThis.setTimeout
  const quick = () => (globalThis.setTimeout = ((fn: () => void, ms = 0) => timer(fn, ms / 20)) as typeof setTimeout)
  const round = (n: number) => Promise.allSettled(Array.from({ length: n }, (_, i) => history(`/round${i}`)))
  const answered = (all: PromiseSettledResult<unknown>[]) => all.filter((r) => r.status === "fulfilled").length

  // Half a second without a line, as a phone changing networks has: 30 cards
  // stayed empty for 15 seconds, and a chart opened meanwhile said it had failed.
  for (const [ms, within] of [[500, 2000], [1500, 3500]]) {
    backAfter(ms)
    const t0 = Date.now()
    const cards = round(30)
    await new Promise((r) => setTimeout(r, 50))
    await history("/chart")
    assert.equal(answered(await cards), 30)
    assert.ok(Date.now() - t0 < within, `断 ${ms} ms，${Date.now() - t0} ms 才读完`)
  }

  // Down for good, two at a time ask for all of them, a few seconds long.
  down = true
  calls = 0
  const t0 = Date.now()
  let left = false
  const card = history("/left", { wanted: () => !left }).catch((e: unknown) => e)
  const all = round(50)
  setTimeout(() => (left = true), 1000)
  assert.equal(answered(await all), 0)
  assert.ok(calls <= 20, `连不上时一轮 50 个查询发了 ${calls} 次`)
  assert.ok(Date.now() - t0 < 6000, `断网 ${Date.now() - t0} ms 才报错`)
  assert.ok((await card) instanceof Unwanted, "等的时候划走的，不算读取失败")
  // As does the next round. From here on a second takes 50 ms.
  quick()
  calls = most = 0
  assert.equal(answered(await round(50)), 0)
  assert.ok(calls <= 10, `之后每轮 50 个查询发了 ${calls} 次`)
  assert.equal(most, 2)
  // A chart opened near the end of the others' tries has all of its own: at the
  // fewest, one pair is under way as it is opened.
  const others = round(50)
  await new Promise((r) => setTimeout(r, 4000))
  calls = 0
  const chart = history("/chart", { rank: "high" })
  hurry()
  await assert.rejects(chart)
  await others
  assert.ok(calls >= 8, `只替它问了 ${calls} 次`)
  // As has the next card, where all those that waited were scrolled past.
  {
    let there = true
    const gone = Array.from({ length: 10 }, (_, i) => history(`/gone${i}`, { wanted: () => there }).catch((e: unknown) => e))
    await new Promise((r) => setTimeout(r, 3000))
    there = false
    for (const e of await Promise.all(gone)) assert.ok(e instanceof Unwanted)
    calls = 0
    await assert.rejects(history("/next"))
    assert.equal(calls, 5)
  }
  // The browser says the line is back: at once, not when the rest is over.
  {
    let online = () => {}
    Object.assign(globalThis, { addEventListener: (type: string, fn: () => void) => void (type === "online" && (online = fn)) })
    const page: typeof import("./api.ts") = await import("./api.ts" + "?online")
    calls = 0
    const cards = Array.from({ length: 10 }, (_, i) => page.history(`/card${i}`))
    // Into the last and longest rest: after eight lost, and a pair for each rest before it.
    while (calls < 8 + 2 * 3 || running) await new Promise((r) => timer(r, 1))
    down = false
    calls = 0
    online()
    assert.equal(calls, 2, "不等歇完就去问")
    await Promise.all(cards)
    assert.equal(calls, 10)
  }
  // One through lets the rest go, each as patient as before.
  down = true
  await round(50)
  down = false
  assert.equal(answered(await round(50)), 50)
  most = 0
  await round(4)
  assert.equal(most, 2, "通过一次就照常两个一起问")
  calls = 0
  backAfter(100)
  await history("/again")
  assert.equal(calls, 2, "通过一次就恢复快速重试")
  // An answer that is a refusal came through as well.
  down = true
  await round(50)
  down = false
  status = 404
  await assert.rejects(history("/refused"), { status: 404 })
  most = 0
  await round(4)
  assert.equal(most, 2, "拒绝也算通了")
  status = 200

  // Through or refused, the line is there: one lost after that is one lost, and
  // the others do not wait for it.
  for (const code of [200, 404]) {
    down = true
    await round(50)
    down = false
    status = code
    await history("/back").catch(() => {})
    status = 200
    const send = globalThis.fetch
    let unlucky = true
    globalThis.fetch = (async (url: string) => {
      if (unlucky && url.endsWith("/unlucky")) {
        unlucky = false
        throw new TypeError("Failed to fetch")
      }
      return send(url)
    }) as unknown as typeof fetch
    const order: string[] = []
    // Of the first rank, or its place in the queue would be the same either way.
    await Promise.all(["/unlucky", "/a", "/b", "/c", "/d"].map((path, i) => history(path, { rank: i ? "normal" : "high" }).then(() => order.push(path))))
    assert.deepEqual(order, ["/a", "/b", "/c", "/d", "/unlucky"], `HTTP ${code}`)
    globalThis.fetch = send
  }
  // And gone again with some of them still to come, they have all their tries again.
  {
    const send = globalThis.fetch
    let through = 0
    backAfter(3000)
    calls = 0
    globalThis.fetch = (async (url: string) => {
      const answer = await send(url)
      if (++through === 4) {
        down = true
        calls = 0
      }
      return answer
    }) as unknown as typeof fetch
    const some = answered(await round(40))
    assert.ok(some >= 4 && some < 10, `${some}`)
    assert.ok(calls >= 12, `第二次断线只问了 ${calls} 次`)
    globalThis.fetch = send
  }

  // One left hanging as the line went holds up none of the others, and fails alone.
  {
    const send = globalThis.fetch
    let hang = () => {}
    globalThis.fetch = (async (url: string) => {
      if (!url.endsWith("/hung")) return send(url)
      calls++
      await new Promise<void>((r) => (hang = r))
      throw new DOMException("signal timed out", "TimeoutError")
    }) as unknown as typeof fetch
    backAfter(1000)
    let end = ""
    void history("/hung").then(() => (end = "读到"), () => (end = "超时"))
    assert.equal(answered(await round(30)), 30)
    assert.equal(end, "")
    // Nor does it take the tries of those that come after the others gave up.
    down = true
    await round(30)
    calls = 0
    await round(30)
    assert.ok(calls >= 5, `有一个挂着时只问了 ${calls} 次`)
    while (!end) {
      hang()
      await new Promise<void>((r) => timer(r, 0))
    }
    assert.equal(end, "超时")
    // Its own tries over while they rest, it is not put back among them.
    end = ""
    void history("/hung").catch(() => (end = "超时"))
    let over = false
    const others = round(30).then(() => (over = true))
    await new Promise((r) => setTimeout(r, 1000))
    while (!end) {
      hang()
      await new Promise<void>((r) => timer(r, 0))
    }
    assert.equal(over, false, "没有跟着别人再等")
    await others
    globalThis.fetch = send
  }
  globalThis.setTimeout = timer
}
console.log("with the line gone, one query asks for all")
