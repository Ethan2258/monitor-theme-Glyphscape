/// <reference types="node" />
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { focusList, listHead, toPixel } from "./utils.ts"

// The list's own heading, which stands past the countries where those are over it, and
// until the first list has drawn one, the place the list goes to: focus fell to the top.
let page: string[] = []
let focused = ""
Object.assign(globalThis, {
  document: { getElementById: (id: string) => (page.includes(id) ? { id, focus: () => void (focused = id) } : null) },
})
for (const [ids, to] of [[["nodes", "list"], "list"], [["nodes"], "nodes"], [[], ""]] as const) {
  page = [...ids]
  focused = ""
  focusList()
  assert.deepEqual([listHead()?.id ?? "", focused], [to, to])
}

// What a page or a tab rises by starts it on a whole pixel of the screen, at the scales Windows
// offers and a phone has: between two, the strips of the cards needed a program of their own on
// the graphics card, and the first way back to the list stood still for 150 ms (index.css).
const css = readFileSync(new URL("../index.css", import.meta.url), "utf8")
for (const [name, ratios] of [["main-rise", [1, 1.125, 1.25, 1.375, 1.5, 1.75, 2, 2.625, 3]], ["tab-rise", [1, 1.25, 1.5, 1.75, 2, 3]]] as const) {
  const px = Number(new RegExp(`@keyframes ${name} \\{[^}]*translateY\\((\\d+)px\\)`).exec(css)?.[1])
  for (const ratio of ratios) assert.ok(Number.isInteger(px * ratio), `${name}：${px}px 在 ${ratio} 倍屏上不是整像素`)
}
// And so are the edges a chart's lines are cut off at (Plot.tsx), never by more than half of one.
for (const ratio of [1, 1.1, 1.25, 1.5, 1.75, 2, 2.625]) {
  for (const at of [0, 4, 68, 701.5, 913]) {
    const to = toPixel(at, ratio)
    assert.ok(Math.abs(to * ratio - Math.round(to * ratio)) < 1e-6 && Math.abs(to - at) * ratio <= 0.5 + 1e-6, `${at} 在 ${ratio} 倍屏上成了 ${to}`)
  }
}
console.log("utils 校验通过")
