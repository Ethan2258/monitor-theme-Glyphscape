/// <reference types="node" />
// What the page keeps of itself to be drawn with next time (frame.ts). Run with `npm test`.
import assert from "node:assert/strict"
import { registerHooks } from "node:module"

import { recordKept, recordNodesSnapshot } from "./admin.ts"
import { cardRoom, headFor, keepFrame, noteCards, readFrame, sizeFor } from "./frame.ts"

const saved = new Map<string, string>()
const tab = new Map<string, string>()
let closed = false
const open = <T>(value: T): T => {
  if (closed) throw new Error("SecurityError")
  return value
}
/** Height of each part on the page, by its `data-frame`. */
const parts: Record<string, number> = { head: 500, lead: 28, stats: 64.5, chips: 28, bar: 34, title: 34, card: 328 }
let probes: number | null = 2
/** Whether the hub has said of a node that nothing probes it. */
let none = false
/** The cards of the list, where the page has more to say of them than the one above. */
let cards: { id: number; top: number; height: number }[] | null = null
const card = ({ id, top, height }: { id: number; top: number; height: number }) => ({ dataset: { node: `${id}` }, getBoundingClientRect: () => ({ top, bottom: top + height, height }) })
Object.assign(globalThis, {
  innerWidth: 1440,
  innerHeight: 900,
  localStorage: {
    getItem: (k: string) => open(saved.get(k) ?? null),
    setItem: (k: string, v: string) => open(void saved.set(k, v)),
    removeItem: (k: string) => open(void saved.delete(k)),
  },
  sessionStorage: {
    getItem: (k: string) => tab.get(k) ?? null,
    setItem: (k: string, v: string) => void tab.set(k, v),
    removeItem: (k: string) => void tab.delete(k),
  },
  document: {
    querySelector: (selector: string) => {
      if (selector.includes("data-ping-open")) return probes === null ? null : { childElementCount: probes }
      if (selector.includes("data-ping-none")) return none ? {} : null
      const height = parts[/data-frame=(\w+)/.exec(selector)![1]]
      return height === undefined ? null : { getBoundingClientRect: () => ({ height }) }
    },
    querySelectorAll: () => (cards ?? [{ id: 1, top: 600, height: parts.card }]).map(card),
  },
})
const KEY = "inkpond:frame"
const page = { name: "我的探针", cards: 9, regions: 5, priced: false, scene: "wraith", view: "cards", open: () => true }

// A browser that has not been here has something to draw all the same.
const first = readFrame()
assert.ok(first.cards > 0 && first.strips > 0 && first.regions > 0 && first.size === undefined)
assert.equal(sizeFor(first, "wraith", "cards"), undefined)

// Kept as the page is left, and read back whole: counts and heights, nothing of any node.
keepFrame(page)
const kept = readFrame()
assert.deepEqual(Object.keys(kept).sort(), ["cards", "name", "priced", "regions", "size", "strips"])
assert.deepEqual([kept.name, kept.cards, kept.regions, kept.priced, kept.strips], ["我的探针", 9, 5, false, 2])
assert.deepEqual(kept.size, { width: 1440, scene: "wraith", view: "cards", ...parts, list: 0, cards: [328] })

// Its heights are of that width, scene and view alone.
assert.equal(sizeFor(kept, "wraith", "cards"), kept.size)
assert.equal(sizeFor(kept, "pond", "cards"), undefined)
assert.equal(sizeFor(kept, "wraith", "table"), undefined)
Object.assign(globalThis, { innerWidth: 1439 })
assert.equal(sizeFor(kept, "wraith", "cards"), undefined)
Object.assign(globalThis, { innerWidth: 1440 })

// Before any strip is in, the number of them known from last time stands.
probes = null
keepFrame(page)
assert.equal(readFrame().strips, 2)

// Of a site that has no probes there are none to keep a place for, from its second visit on.
none = true
keepFrame(page)
assert.equal(readFrame().strips, 0)
// One machine without is not the site.
probes = 3
keepFrame(page)
assert.equal(readFrame().strips, 3)
none = false
probes = 2
keepFrame(page)

// A card's height is that of one on screen: one out of sight may never have been
// drawn, and stands at what it was taken for. With none on screen, the last stands.
cards = [{ id: 1, top: -3000, height: 328 }, { id: 2, top: -200, height: 328 }, { id: 3, top: 100, height: 254 }, { id: 4, top: 370, height: 254 }]
keepFrame(page)
assert.equal(readFrame().size!.card, 254)
cards = [{ id: 1, top: -3000, height: 328 }, { id: 2, top: 2000, height: 328 }]
keepFrame(page)
assert.equal(readFrame().size!.card, 254)
cards = []
keepFrame({ ...page, scene: "pond" })
assert.equal(readFrame().size!.card, 0, "另一种场景下没有量过")
cards = null
keepFrame(page)

// Back on the list, each card is taken to be as tall as it was left until it is drawn; one not seen, as the others.
assert.equal(cardRoom(1), 328)
cards = [{ id: 1, top: -400, height: 110.5 }, { id: 2, top: 20, height: 254 }]
noteCards()
assert.deepEqual([cardRoom(1), cardRoom(2), cardRoom(9)], [110.5, 254, 254])

// Loaded again they are taken for that too: one to a row, some shorter for want of
// probes, a phone's list left half-way down came back a card or more off. Of a node
// no one else sees nothing is kept, and a node's page, with no cards on it, leaves them be.
recordNodesSnapshot([{ id: 1, public: true }, { id: 2 }, { id: 3, public: false }])
cards = [{ id: 1, top: -400, height: 110.5 }, { id: 2, top: 20, height: 254 }, { id: 3, top: 290, height: 180 }]
recordKept()
cards = []
recordKept()
assert.deepEqual(JSON.parse(tab.get("inkpond:rooms")!), [[1, 110.5], [2, 254]])
// As tall as they are when the page is left, not as when the list was last noted down.
cards = [{ id: 1, top: -400, height: 90 }]
recordKept()
assert.deepEqual(JSON.parse(tab.get("inkpond:rooms")!), [[1, 90]])
cards = [{ id: 1, top: -400, height: 110.5 }, { id: 2, top: 20, height: 254 }]
recordKept()
type Again = typeof import("./frame.ts")
const again = (await import("./frame.ts" + "?again")) as Again
assert.deepEqual([again.cardRoom(1), again.cardRoom(2), again.cardRoom(3)], [110.5, 254, 328])
for (const odd of ["9", "{}", "[1,null]", '["x"]']) {
  tab.set("inkpond:rooms", odd)
  assert.equal(((await import("./frame.ts" + `?${encodeURIComponent(odd)}`)) as Again).cardRoom(1), 328, odd)
}

// So does the page drawn ahead of them, for as many as it draws; not for the
// operator, whose list has cards in it that no one else sees.
cards = Array.from({ length: 30 }, (_, i) => ({ id: i + 1, top: 600 + i * 300, height: i % 2 ? 254 : 328 }))
keepFrame(page)
assert.deepEqual(readFrame().size!.cards!.slice(0, 3), [328, 254, 328])
assert.ok(readFrame().size!.cards!.length < 20)
keepFrame({ ...page, unlisted: true })
assert.equal(readFrame().size!.cards, undefined)
cards = null

// The table's height with rows in it that only the operator sees is no one else's.
parts.list = 695
keepFrame({ ...page, view: "table" })
assert.equal(readFrame().size!.list, 695)
keepFrame({ ...page, view: "table", unlisted: true })
assert.equal(readFrame().size!.list, 0)
assert.deepEqual(Object.keys(readFrame()).sort(), ["cards", "name", "priced", "regions", "size", "strips"])
delete parts.list

// The head of a node's page, as tall as its name and its remark make it, is kept
// beside the list's: of that node, window and scene alone.
keepFrame(page)
parts.node = 181.5
keepFrame({ node: 7, scene: "wraith" })
assert.equal(headFor(readFrame(), "wraith", 7), 181.5)
assert.deepEqual([headFor(readFrame(), "wraith", 8), headFor(readFrame(), "pond", 7), headFor(readFrame(), "wraith", null)], [undefined, undefined, undefined])
Object.assign(globalThis, { innerWidth: 390 })
assert.equal(headFor(readFrame(), "wraith", 7), undefined)
Object.assign(globalThis, { innerWidth: 1440 })
assert.deepEqual([readFrame().cards, sizeFor(readFrame(), "wraith", "cards")?.card], [9, 328])
keepFrame(page)
assert.equal(headFor(readFrame(), "wraith", 7), 181.5, "离开列表时它还在")
// Until that node is no longer one that any visitor may see.
keepFrame({ ...page, open: (id: number) => id !== 7 })
assert.equal(readFrame().node, undefined)
delete parts.node

// A node opened from the list on a first visit, and the tab closed there: the next one
// still starts with the list as it was, which it had only been noted down for as a page closed.
{
  registerHooks({
    resolve: (name, context, next) =>
      name === "react" ? { url: "data:text/javascript,export const useEffect = (fn) => void fn(), useRef = (current) => ({ current })", shortCircuit: true } : next(name, context),
  })
  const leaves: (() => void)[] = []
  Object.assign(document, { addEventListener: () => {} })
  Object.assign(globalThis, { addEventListener: (_: string, leave: () => void) => leaves.push(leave) })
  const { cardRoom, noteList, useFrame: show } = (await import("./frame.ts" + "?hooks")) as Again
  saved.delete(KEY)
  show(null)
  noteList()
  assert.equal(saved.has(KEY), false, "还没有列表")
  show(page)
  noteList()
  // Each of its cards too, for the way back.
  cards = [{ id: 1, top: -400, height: 120 }, { id: 2, top: 20, height: 254 }]
  noteList()
  cards = null
  assert.deepEqual([cardRoom(1), cardRoom(2)], [120, 254])
  noteList()
  parts.node = 148
  show({ node: 3, scene: "wraith" })
  leaves[0]()
  delete parts.node
  const next = readFrame()
  assert.deepEqual([next.cards, sizeFor(next, "wraith", "cards")?.card, headFor(next, "wraith", 3)], [9, 328, 148])
}

// A page the frame is not of leaves what there is; one closed to the public takes it away.
keepFrame(null)
assert.equal(readFrame().cards, 9)
keepFrame(false)
assert.equal(saved.has(KEY), false)
assert.deepEqual(readFrame(), first)

// What an older or a newer version wrote, or another page of this origin, is not drawn from.
for (const odd of ["", "null", "9", "[]", "{", '{"name":"x"}', '{"name":"x","cards":"9","strips":3,"regions":4,"priced":true}']) {
  saved.set(KEY, odd)
  assert.deepEqual(readFrame(), first, odd)
}
const old = { ...kept, size: { width: 1440, scene: "wraith", view: "cards", head: 500 } }
saved.set(KEY, JSON.stringify(old))
assert.equal(readFrame().cards, 9)
assert.equal(sizeFor(readFrame(), "wraith", "cards"), undefined, "少一项高度就不用")
saved.set(KEY, JSON.stringify({ ...kept, size: { ...kept.size, cards: { 1: 328 } } }))
assert.equal(sizeFor(readFrame(), "wraith", "cards"), undefined, "卡片高度不是一列就不用")

// Storage closed.
closed = true
assert.deepEqual(readFrame(), first)
keepFrame(page)
keepFrame(false)

console.log("frame 校验通过")
