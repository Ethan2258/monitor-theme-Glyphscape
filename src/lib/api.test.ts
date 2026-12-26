/// <reference types="node" />
import assert from "node:assert/strict"
import { api, backfill, groupsOf, history, fillTurn, hurry, isFilling, joinFill, lineFrom, noList, onFill, packLine, reuseNodes, safeNodes, sample, sampleCached, shareFill, SPEED_KEPT, SPEED_WINDOW, speedHistory, throughput, Unwanted, widestGap, type Node } from "./api.ts"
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
    return { ok: type === "basic", status: type === "basic" ? 200 : 0, type, json: async () => ({}) }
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
  await assert.rejects(api("/away"), { status: 0, message: "网络连接失败，稍后再试" })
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
  // More nodes than it asks for: nothing is on its way.
  await backfill(Array.from({ length: 60 }, (_, i) => i + 100), now - 600_000, now)
  assert.equal(isFilling(), false)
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
