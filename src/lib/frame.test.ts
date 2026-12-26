/// <reference types="node" />
// What the page keeps of itself to be drawn with next time (frame.ts). Run with `npm test`.
import assert from "node:assert/strict"

import { keepFrame, readFrame, sizeFor } from "./frame.ts"

const saved = new Map<string, string>()
let closed = false
const open = <T>(value: T): T => {
  if (closed) throw new Error("SecurityError")
  return value
}
/** Height of each part on the page, by its `data-frame`. */
const parts: Record<string, number> = { head: 500, lead: 28, stats: 64.5, chips: 28, bar: 34, title: 34, card: 328 }
let probes: number | null = 2
Object.assign(globalThis, {
  innerWidth: 1440,
  localStorage: {
    getItem: (k: string) => open(saved.get(k) ?? null),
    setItem: (k: string, v: string) => open(void saved.set(k, v)),
    removeItem: (k: string) => open(void saved.delete(k)),
  },
  document: {
    querySelector: (selector: string) => {
      if (selector.includes("data-ping-open")) return probes === null ? null : { childElementCount: probes }
      const height = parts[/data-frame=(\w+)/.exec(selector)![1]]
      return height === undefined ? null : { getBoundingClientRect: () => ({ height }) }
    },
  },
})
const KEY = "inkpond:frame"
const page = { name: "我的探针", cards: 9, regions: 5, priced: false, scene: "wraith", view: "cards" }

// A browser that has not been here has something to draw all the same.
const first = readFrame()
assert.ok(first.cards > 0 && first.strips > 0 && first.regions > 0 && first.size === undefined)
assert.equal(sizeFor(first, "wraith", "cards"), undefined)

// Kept as the page is left, and read back whole: counts and heights, nothing of any node.
keepFrame(page)
const kept = readFrame()
assert.deepEqual(Object.keys(kept).sort(), ["cards", "name", "priced", "regions", "size", "strips"])
assert.deepEqual([kept.name, kept.cards, kept.regions, kept.priced, kept.strips], ["我的探针", 9, 5, false, 2])
assert.deepEqual(kept.size, { width: 1440, scene: "wraith", view: "cards", ...parts, list: 0 })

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

// Storage closed.
closed = true
assert.deepEqual(readFrame(), first)
keepFrame(page)
keepFrame(false)

console.log("frame 校验通过")
