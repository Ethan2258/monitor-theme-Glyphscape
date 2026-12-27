/// <reference types="node" />
import assert from "node:assert/strict"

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
const { clearSnapshots, keepWithList, leaveAtOnce, mayKeep, readKept, readMeSnapshot, readNodesSnapshot, recordKept, recordMeSnapshot, recordNodesSnapshot } = await import("./admin.ts")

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
assert.ok(kept.has("inkpond:me"))
recordKept()
assert.equal(readKept("inkpond:extra"), null, "没有列表时不单独留")
recordNodesSnapshot(nodes, true)
recordKept()
// Unreadable, it counts as none.
kept.set("inkpond:extra", "{")
assert.equal(readKept("inkpond:extra"), null)
recordKept()
assert.deepEqual(readKept("inkpond:extra"), [1])

// Some of it outlasts the tab, and is of the same nodes and gone with the list all the same.
keepWithList("inkpond:days", (open) => nodes.map((n) => n.id).filter(open), true)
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
