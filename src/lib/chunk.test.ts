/// <reference types="node" />
import assert from "node:assert/strict"
import { chunk } from "./chunk.ts"

// A file that failed to arrive is asked for again the next time, and one that
// arrived is not: kept, a failed prefetch blanked the page on the next click.
let calls = 0
let online = false
const page = chunk(async () => {
  calls++
  if (!online) throw new TypeError("Failed to fetch dynamically imported module")
  return "page"
})
await assert.rejects(page.load())
assert.equal(page.ready(), null)
online = true
const [a, b] = await Promise.all([page.load(), page.load()])
assert.deepEqual([a, b, page.ready(), await page.load()], ["page", "page", "page", "page"])
assert.equal(calls, 2)
console.log("chunk 校验通过")
