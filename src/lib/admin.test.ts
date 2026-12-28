/// <reference types="node" />
import assert from "node:assert/strict"
import { mock } from "node:test"

const kept = new Map<string, string>()
Object.assign(globalThis, {
  sessionStorage: {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  },
})
const lasting = new Map<string, string>()
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => lasting.get(k) ?? null,
    setItem: (k: string, v: string) => void lasting.set(k, v),
    removeItem: (k: string) => void lasting.delete(k),
  },
})
const { clearSnapshots, installFetchSnapshot, keepWithList, leaveAtOnce, mayKeep, readKept, readMeSnapshot, readNodesSnapshot, recordKept, recordMeSnapshot, recordNodesSnapshot } = await import("./admin.ts")

// What outlives the page in this tab is what any visitor may see: an operator
// who signs out by way of a full page load would otherwise leave the rest.
const nodes = [
  { id: 1, name: "a", public: true, ip: "203.0.113.7", hostname: "secret-host", remark: "secret-remark", public_remark: "ok" },
  { id: 2, name: "hidden-node", public: false },
]
recordMeSnapshot({ authed: true, public_page: true })
recordNodesSnapshot(nodes, true)
const text = [...kept.values()].join("\n")
for (const word of ["203.0.113.7", "secret-host", "secret-remark", "hidden-node"]) assert.ok(!text.includes(word), word)
assert.ok(text.includes("public_remark"))
// The page itself, and the panel it hands over to, keep the whole list.
assert.equal(readNodesSnapshot()?.length, 2)

// What else the page has of its nodes, the speed line and the latency strips, is
// kept beside the list: of the same nodes, for as long as the list is.
keepWithList("inkpond:extra", (open) => nodes.map((n) => n.id).filter(open))
recordKept()
assert.deepEqual(readKept("inkpond:extra"), [1], "没有公开的节点不留")
clearSnapshots(true)
assert.equal(readKept("inkpond:extra"), null, "节点改动后和列表一起清掉")
assert.equal(mayKeep(1), false, "清掉以后，路上的答案不再写进来")
assert.ok(kept.has("inkpond:me"))
recordKept()
assert.equal(readKept("inkpond:extra"), null, "没有列表时不单独留")
recordNodesSnapshot(nodes, true)
assert.equal(mayKeep(1), true)
recordKept()
// Unreadable, it counts as none.
kept.set("inkpond:extra", "{")
assert.equal(readKept("inkpond:extra"), null)
recordKept()
assert.deepEqual(readKept("inkpond:extra"), [1])

// Some of it outlasts the tab, and is of the same nodes and gone with the list all the same.
keepWithList("inkpond:days", (open) => nodes.map((n) => n.id).filter(open), "lasting")
recordKept()
assert.equal(lasting.get("inkpond:days"), "[1]")
assert.deepEqual([readKept("inkpond:days"), kept.has("inkpond:days")], [[1], false])
assert.deepEqual([mayKeep(1), mayKeep(2)], [true, false], "没有公开的节点不留")

// With the status page closed there is no list any visitor may see.
recordMeSnapshot({ authed: true, public_page: false })
assert.equal(kept.size, 0)
assert.equal(lasting.size, 0, "公开页关闭后，留到下次的也清掉")
assert.equal(mayKeep(1), false)
recordNodesSnapshot(nodes, true)
recordKept()
assert.equal(kept.size, 0)
assert.equal(lasting.size, 0)

// No room for the newer one, the older goes: it would pass for what was on screen.
recordMeSnapshot({ authed: false, public_page: true })
recordNodesSnapshot(nodes)
recordKept()
assert.deepEqual([kept.has("inkpond:nodes"), lasting.has("inkpond:days")], [true, true])
{
  const room = [sessionStorage.setItem, localStorage.setItem]
  sessionStorage.setItem = localStorage.setItem = () => {
    throw new DOMException("full", "QuotaExceededError")
  }
  recordNodesSnapshot(nodes)
  recordKept()
  assert.deepEqual([[...kept.keys()], [...lasting.keys()]], [["inkpond:me"], []])
  ;[sessionStorage.setItem, localStorage.setItem] = room
}
recordMeSnapshot({ authed: true, public_page: false })

// How far down the page was says nothing of any node, and is kept all the same.
keepWithList("inkpond:left", () => 700, "always")
recordKept()
assert.deepEqual([...kept], [["inkpond:left", "700"]])
assert.equal(lasting.size, 0)

// Only what this page itself would have left there is taken up: of anything else,
// a visitor was sent off to sign in, or the page did not come up at all.
for (const odd of ['{"authed":false,"public_page":false}', '{"authed":true}', "{}", "[]", "7", '"x"', "{", "null"]) {
  clearSnapshots()
  kept.set("inkpond:me", odd)
  assert.equal(readMeSnapshot(), null, odd)
}
for (const odd of ["[null]", "[7]", '[{"id":1}]', '[{"id":1,"name":"a"},null]', '{"nodes":[]}', "7", "{"]) {
  clearSnapshots()
  kept.set("inkpond:nodes", odd)
  assert.equal(readNodesSnapshot(), null, odd)
}
clearSnapshots()
recordMeSnapshot({ authed: false, public_page: true, site_name: "x" })
recordNodesSnapshot(nodes)
{
  const { readMeSnapshot, readNodesSnapshot } = (await import("./admin.ts" + "?next")) as typeof import("./admin.ts")
  assert.deepEqual([readMeSnapshot<{ site_name: string }>()?.site_name, readNodesSnapshot<{ id: number }>()?.map((n) => n.id)], ["x", [1]])
}

// The panel mounted in the page signs out, or changes what the list is made of:
// what is kept here goes with it, and only then.
{
  const real = async () => new Response("{}")
  Object.assign(globalThis, { window: { fetch: real }, location: { href: "https://example.com/admin/nodes" } })
  const left = async (method: string, path: string) => {
    recordMeSnapshot({ authed: true, public_page: true })
    recordNodesSnapshot(nodes, true)
    recordKept()
    const off = installFetchSnapshot()
    await window.fetch(path, { method })
    off()
    return [kept.has("inkpond:me"), kept.has("inkpond:nodes"), lasting.has("inkpond:days"), mayKeep(1)]
  }
  for (const [method, path, stays] of [
    ["GET", "/api/audit", [true, true, true, true]],
    ["POST", "/api/audit", [true, true, true, true]],
    ["POST", "/api/auth/logout", [false, false, false, false]],
    ["POST", "/api/logout", [false, false, false, false]],
    ["POST", "/api/auth/login", [false, false, false, false]],
    ["PUT", "/api/settings", [false, false, false, false]],
    ["POST", "/api/db/restore", [false, false, false, false]],
    ["POST", "/api/nodes", [true, false, false, false]],
    ["PATCH", "/api/nodes/1", [true, false, false, false]],
  ] as const) assert.deepEqual(await left(method, path), stays, `${method} ${path}`)
  assert.equal(window.fetch === real, false)
  // Its first look at both is what the page had; from then on it asks for itself.
  recordMeSnapshot({ authed: true, public_page: true, site_name: "x" })
  recordNodesSnapshot(nodes, true)
  const off = installFetchSnapshot()
  const answers = []
  for (const path of ["/api/me", "/api/nodes", "/api/me", "/api/nodes"]) answers.push(await (await window.fetch(path)).json())
  off()
  assert.deepEqual(answers, [{ authed: true, public_page: true, site_name: "x" }, { nodes, admin: true }, {}, {}])
  // Not of a list that does not say whose it is, as an older hub's, nor a second and a half later.
  const had = async (admin?: boolean, ms = 0) => {
    recordMeSnapshot({ authed: true, public_page: true })
    recordNodesSnapshot(nodes, admin)
    mock.timers.enable({ apis: ["setTimeout"] })
    const off = installFetchSnapshot()
    mock.timers.tick(ms)
    const answers = []
    for (const path of ["/api/me", "/api/nodes"]) answers.push(await (await window.fetch(path)).text() !== "{}")
    off()
    mock.timers.reset()
    return answers
  }
  assert.deepEqual(await had(true), [true, true])
  assert.deepEqual(await had(undefined), [true, false], "列表没说是谁的，后台自己去问")
  assert.deepEqual(await had(true, 1499), [true, true])
  assert.deepEqual(await had(true, 1500), [false, false], "一秒半以后不给旧的")
  // The theme's settings changed there, or brought back with all else, are asked for anew.
  const settings = ["inkpond:config", "inkpond:mode", "inkpond:scene-site"]
  const settled = async (method: string, path: string) => {
    for (const key of settings) lasting.set(key, "1")
    const off = installFetchSnapshot()
    await window.fetch(path, { method })
    off()
    return settings.filter((key) => lasting.delete(key)).length
  }
  assert.equal(await settled("PUT", "/api/themes/inkpond/config"), 0)
  assert.equal(await settled("POST", "/api/db/restore"), 0)
  assert.equal(await settled("GET", "/api/themes/inkpond/config"), 3)
  assert.equal(await settled("PUT", "/api/settings"), 3)
}

// On its way to the panel, which has no fade between pages, the page calls its
// own off; to a page that has one, it is let run.
{
  let done: string[] = []
  const leave = (url: string | null, fades = true) => {
    done = []
    const end = { catch: () => void done.push("接住") }
    const fade = { ready: end, updateCallbackDone: end, finished: end, skipTransition: () => void done.push("取消") }
    leaveAtOnce({ viewTransition: fades ? fade : null, activation: { entry: { url } } } as unknown as Event)
    return done.join(" ")
  }
  Object.assign(globalThis, { location: { href: "https://example.com/node/3" } })
  assert.equal(leave("https://example.com/admin/"), "接住 接住 接住 取消")
  assert.equal(leave("https://example.com/admin/nodes"), "接住 接住 接住 取消")
  assert.equal(leave("https://example.com/"), "")
  assert.equal(leave(null), "")
  assert.equal(leave("https://example.com/admin/", false), "")
}
console.log("admin 校验通过")
