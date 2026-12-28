/// <reference types="node" />
// The live list (useNodes, api.ts) as the page is hidden, returned to and left, and as the hub goes quiet. Run with `npm test`.
import assert from "node:assert/strict"
import { setMaxListeners } from "node:events"
import { registerHooks } from "node:module"
import { mock } from "node:test"

// The hook runs on a stand-in for React: its states in the order it asks for them, its effect at once.
let states: unknown[] = []
/** Whether the list was last set in a transition, which waits its turn behind the scenes' frames. */
let inTransition = false
let listWaited: boolean | null = null
let unmount = () => {}
Object.assign(globalThis, {
  react: {
    useState: (first: unknown) => {
      const mine = states
      const i = mine.push(typeof first === "function" ? first() : first) - 1
      return [mine[i], (next: unknown) => {
        if (!i) listWaited = inTransition
        mine[i] = typeof next === "function" ? next(mine[i]) : next
      }]
    },
    useEffect: (fn: () => () => void) => void (unmount = fn()),
    startTransition: (fn: () => void) => {
      inTransition = true
      fn()
      inTransition = false
    },
    useSyncExternalStore: () => 0,
    useRef: (current: unknown) => ({ current }),
  },
})
registerHooks({
  resolve: (name, context, next) =>
    name === "react" ? { url: "data:text/javascript,export const { useState, useEffect, useRef, startTransition, useSyncExternalStore } = globalThis.react", shortCircuit: true } : next(name, context),
})

mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1_800_000_000_000 })
performance.now = () => Date.now()
/** Lets answers through, and `ms` go by. */
const pass = async (ms = 0) => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r))
  if (!ms) return
  mock.timers.tick(ms)
  await pass()
}

const kept = new Map<string, string>()
const store = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) }
const page = Object.assign(new EventTarget(), { hidden: false, querySelectorAll: () => [] })
const tab = new EventTarget()
// Every page opened below listens on the one window there is.
setMaxListeners(0, tab)
const streams: { onmessage: (event: { data: string }) => void; onclose: () => void; readyState: number }[] = []
Object.assign(globalThis, {
  sessionStorage: store,
  localStorage: store,
  document: page,
  location: { protocol: "https:", host: "hub" },
  addEventListener: tab.addEventListener.bind(tab),
  removeEventListener: tab.removeEventListener.bind(tab),
  dispatchEvent: tab.dispatchEvent.bind(tab),
  WebSocket: class {
    static OPEN = 1
    readyState = 1
    onmessage = () => {}
    onclose = () => {}
    constructor() {
      streams.push(this)
    }
    close() {
      this.readyState = 3
    }
  },
})

/** What the hub answers for the list: a status, or nothing at all. */
let list: number | "nothing" = 200
let asked = 0
/** What the answers wait for, if anything. */
let held: Promise<void> | null = null
const nodes = (name: string) => [{ id: 1, name, public: true, online: false, metrics: null, sort: 0 }]
globalThis.fetch = (async () => {
  asked++
  if (list === "nothing") await new Promise(() => {})
  await held
  return { ok: list === 200, status: list, headers: new Headers(), text: async () => "", json: async () => ({ nodes: nodes("首个") }) }
}) as unknown as typeof fetch
const push = (name: string) => streams.at(-1)!.onmessage({ data: JSON.stringify({ nodes: nodes(name) }) })
const hide = (hidden: boolean) => {
  page.hidden = hidden
  page.dispatchEvent(new Event("visibilitychange"))
}

type Api = typeof import("./api.ts")
let opened = 0
/** The hook in a page freshly opened; its states: the list, the error, the refusals, and whether the list is live. */
async function open(): Promise<{ api: Api; now: () => { names: string[]; error: unknown; closed: unknown; fresh: unknown } }> {
  const api = (await import("./api.ts" + `?nodes${opened++}`)) as Api
  const mine: unknown[] = (states = [])
  asked = 0
  api.useNodes()
  await pass()
  return { api, now: () => ({ names: ((mine[0] ?? []) as { name: string }[]).map((n) => n.name), error: mine[1], closed: mine[2], fresh: mine[3] }) }
}
const saved = () => (JSON.parse(kept.get("inkpond:nodes") ?? "[]") as { name: string }[]).map((n) => n.name)

// The first list is kept at once, for a handoff straight after; of the rest the last,
// as the page is hidden, left, or handed over: the next page starts from it.
{
  const { now } = await open()
  assert.deepEqual([now().names, saved()], [["首个"], ["首个"]])
  push("第二份")
  await pass(2_000)
  assert.deepEqual([now().names, saved()], [["第二份"], ["首个"]])
  tab.dispatchEvent(new Event("pagehide"))
  assert.deepEqual(saved(), ["第二份"])
  push("第三份")
  await pass(2_000)
  hide(true)
  assert.deepEqual(saved(), ["第三份"])
  hide(false)
  await pass(2_000)
  push("第四份")
  await pass(2_000)
  unmount()
  assert.deepEqual(saved(), ["第四份"])
  console.log("离开时留下最后一份列表")
}

// A page that is left is hidden first, and has everything kept once.
{
  await open()
  let times = 0
  ;(await import("./admin.ts")).keepWithList("inkpond:times", () => ++times, "always")
  await pass(2_000)
  hide(true)
  tab.dispatchEvent(new Event("pagehide"))
  assert.equal(times, 1)
  hide(false)
  await pass(2_000)
  tab.dispatchEvent(new Event("pagehide"))
  assert.equal(times, 2)
  unmount()
  console.log("藏起来再离开只存一次")
}

// An answer that comes after a push that is newer than the question.
{
  let answer = () => {}
  held = new Promise((r) => (answer = r))
  const { now } = await open()
  await pass(1_000)
  push("推送")
  await pass(1_000)
  answer()
  held = null
  await pass(1_000)
  assert.deepEqual(now().names, ["推送"], "晚到的旧答案盖掉了新列表")
  unmount()
  console.log("晚到的旧答案不算")
}

// The first list, where there is nothing on the page yet, is drawn at once: in a
// transition it came a second or two late on a machine the scene kept busy. All
// others wait their turn, the first after a reload too, which has the last one to show.
{
  // Kept in memory as well, by a module these pages share.
  ;(await import("./admin.ts")).clearSnapshots()
  await open()
  assert.equal(listWaited, false, "空白页上的第一份列表排在动画后面")
  push("第二份")
  await pass(2_000)
  assert.equal(listWaited, true)
  unmount()
  await open()
  assert.equal(listWaited, true, "刷新后已有列表可看，不必抢在动画前面")
  unmount()
  console.log("空白页上的第一份列表马上画")
}

// Every refusal counts: the page asks who it is talking to at each, and only the second is an error.
{
  kept.clear()
  list = 401
  const { api, now } = await open()
  assert.deepEqual([now().closed, now().error], [1, null])
  assert.equal(api.isFilling(), false, "列表取不到，也就没有历史要等")
  // The stream says nothing either: replaced after ten seconds, with the list asked for again.
  await pass(10_000)
  assert.equal(now().closed, 2)
  assert.notEqual(now().error, null)
  await pass(5_000)
  assert.equal(now().closed, 3)
  list = 200
  await pass(5_000)
  assert.deepEqual([now().names, now().error, now().closed, now().fresh], [["首个"], null, 0, true])
  unmount()
  console.log("每次 401 都算一次")
}

// Hidden, the page expects a list and its history again, so that the strips on its cards come
// with them; opened in the background too, where the list it takes for the title is not that one.
{
  const { api } = await open()
  assert.equal(api.isFilling(), false)
  hide(true)
  assert.equal(api.isFilling(), true, "回来后的第一份还没到")
  hide(false)
  await pass()
  assert.equal(api.isFilling(), false)
  unmount()
  page.hidden = true
  const behind = await open()
  assert.deepEqual([asked, behind.now().names, behind.api.isFilling()], [1, ["首个"], true])
  hide(false)
  await pass()
  assert.deepEqual([asked, behind.api.isFilling()], [2, false])
  unmount()
  console.log("回到页面时，延迟条等第一份列表")
}

// But not for a list that does not come: with neither it nor the stream answering, the
// strips were those of before the page was hidden for another two minutes.
{
  const { api, now } = await open()
  hide(true)
  await pass(300_000)
  assert.equal(api.isFilling(), true, "藏着的时候不算")
  list = "nothing"
  hide(false)
  await pass(1_000)
  assert.equal(api.isFilling(), true)
  await pass(5_000)
  assert.equal(api.isFilling(), false, "等几秒就不等了")
  // Late, it is taken all the same.
  push("迟到")
  await pass()
  assert.deepEqual(now().names, ["迟到"])
  // Nor does the wait of one return end the next one's.
  list = 200
  hide(true)
  hide(false)
  await pass(3_000)
  hide(true)
  await pass(4_000)
  assert.equal(api.isFilling(), true)
  unmount()
  console.log("列表不来时，延迟条自己去问")
}

// A machine made private while the page is open: whether its answers may be kept goes by the
// list on screen, not by the first, though that is written only as the page is left. Its day
// was written to the browser's storage again an hour later.
{
  kept.clear()
  page.hidden = false
  const { mayKeep } = await import("./admin.ts")
  await open()
  assert.equal(mayKeep(1), true)
  streams.at(-1)!.onmessage({ data: JSON.stringify({ nodes: [{ ...nodes("首个")[0], public: false }] }) })
  await pass()
  assert.equal(mayKeep(1), false)
  assert.deepEqual(saved(), ["首个"], "不是每次推送都写")
  unmount()
  assert.deepEqual(saved(), [])
  console.log("改成不公开以后，新来的也不留")
}

// The hub back after ten seconds and more without a list counts as the line back: whatever
// failed meanwhile, strips, charts or a scene's file, is asked for again then. Where a proxy
// refuses the stream, a list every five seconds is all there is, and no such thing.
{
  let back = 0
  const count = () => void back++
  tab.addEventListener("online", count)
  const { now } = await open()
  streams.at(-1)!.onclose()
  for (let i = 0; i < 4; i++) {
    await pass(5_000)
    if (i) streams.at(-1)!.onclose()
  }
  assert.equal(back, 0, "列表没有断过")
  list = 502
  for (let i = 0; i < 4; i++) await pass(5_000)
  assert.equal(back, 0)
  list = 200
  await pass(5_000)
  assert.deepEqual([now().error, back], [null, 1])
  await pass(5_000)
  assert.equal(back, 1)
  unmount()
  // Nor one the page never had: opened while the hub was away, its scene, its globe and
  // the reader's name had failed as well, and came with their own next tries, a minute apart.
  list = 502
  await open()
  streams.at(-1)!.onclose()
  await pass(5_000)
  streams.at(-1)!.onclose()
  await pass(5_000)
  assert.equal(back, 1)
  list = 200
  await pass(5_000)
  assert.equal(back, 2, "开页时 hub 不通，第一份列表就是恢复")
  unmount()
  tab.removeEventListener("online", count)
  console.log("hub 恢复时，失败过的马上再问")
}

// The line's past too. Lost to an outage as the page opened, it was asked for once a minute was
// over, though the strips and the scene were long back: 40 seconds after one of 20. As the hub
// is back, or the browser says the connection is; but not what the hub refused.
{
  const usual = globalThis.fetch
  let lost: "" | "history" | "all" = "history"
  /** Whether the hub refuses the history, and how many of the next queries are lost all the same. */
  let refuses = false
  let unlucky = 0
  let queries = 0
  const metrics = { uptime: 1, cpu: 1, load: [0, 0, 0], mem_total: 1, mem_used: 1, swap_total: 0, swap_used: 0, disk_total: 1, disk_used: 1, net_rx: 1, net_tx: 1, total_rx: 1, total_tx: 1, month_rx: 1, month_tx: 1, tcp: 1, udp: 1, procs: 1 }
  const machines = [1, 2].map((id) => ({ ...nodes(`机器${id}`)[0], id, online: true, metrics }))
  globalThis.fetch = (async (url: string) => {
    const history = url.includes("/metrics")
    if (history) queries++
    // One of them not even refused, but never answered.
    if (history && lost && url.includes("/2/")) throw new DOMException("", "TimeoutError")
    if (history ? lost || unlucky-- > 0 : lost === "all") throw new TypeError("Failed to fetch")
    if (history && refuses) return { ok: false, status: 401, headers: new Headers(), text: async () => "" }
    const minute = Math.floor(Date.now() / 60_000) * 60
    const past = Array.from({ length: 13 }, (_, i) => ({ ts: minute - (i + 1) * 60, net_rx: 1, net_tx: 1 }))
    return { ok: true, status: 200, headers: new Headers(), json: async () => (history ? { step: 60, metrics: past } : { nodes: machines }) }
  }) as unknown as typeof fetch
  const live = () => streams.at(-1)!.onmessage({ data: JSON.stringify({ nodes: machines }) })
  const whole = (api: Api) => api.widestGap(Date.now() - 600_000, Date.now()) <= 90_000
  /** `ms` by in steps, as each try waits for the one before it. */
  const wait = async (ms: number, each = () => {}) => {
    for (let t = 0; t < ms; t += 500) {
      if (t % 2_000 === 0) each()
      await pass(500)
    }
  }

  /** A page with nothing kept from the one before. */
  const first = async () => {
    kept.clear()
    ;(await import("./admin.ts")).clearSnapshots()
    queries = 0
    return (await open()).api
  }

  let api = await first()
  lost = "all"
  streams.at(-1)!.onclose()
  await wait(20_000)
  assert.equal(whole(api), false)
  ;[lost, unlucky, queries] = ["", 1, 0]
  await wait(6_000)
  assert.ok(queries >= 2, `hub 回来 6 秒，曲线的历史问了 ${queries} 次`)
  assert.equal(whole(api), true, "路上又丢一次，照样再试")
  unmount()

  lost = "history"
  api = await first()
  await wait(8_000, live)
  ;[lost, queries] = ["", 0]
  await wait(4_000, live)
  assert.equal(queries, 0, "没人说恢复了，等满一分钟")
  tab.dispatchEvent(new Event("online"))
  await wait(2_000, live)
  assert.deepEqual([queries, whole(api)], [2, true], "浏览器说恢复了")
  unmount()

  refuses = true
  api = await first()
  await wait(4_000, live)
  assert.deepEqual([queries > 0, whole(api)], [true, false])
  lost = "all"
  streams.at(-1)!.onclose()
  await wait(15_000)
  ;[lost, queries] = ["", 0]
  await wait(6_000)
  assert.equal(queries, 0, "hub 拒绝过的不再问")
  unmount()
  globalThis.fetch = usual
  console.log("hub 恢复时，曲线的历史马上补")
}

// What the page did not get and cannot do without, the site's name or its settings: again in
// a second, each five after that, and as the hub is back, but not in a hidden tab.
{
  const { api } = await open()
  let times = 0
  const stop = api.askAgain(() => void times++)
  const after = async (ms: number) => (await pass(ms), times)
  assert.deepEqual([await after(900), await after(100), await after(3_900), await after(100)], [0, 1, 1, 2])
  tab.dispatchEvent(new Event("online"))
  assert.equal(times, 3)
  page.hidden = true
  assert.equal(await after(5_000), 3)
  page.hidden = false
  assert.equal(await after(5_000), 4)
  stop()
  tab.dispatchEvent(new Event("online"))
  assert.equal(await after(10_000), 4)
  const early = api.askAgain(() => void times++)
  early()
  assert.equal(await after(2_000), 4)
  unmount()
  console.log("站名和设置丢了，一秒后再问")
}
mock.timers.reset()
