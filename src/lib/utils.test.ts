/// <reference types="node" />
import assert from "node:assert/strict"
import { focusList, listHead } from "./utils.ts"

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
console.log("utils 校验通过")
