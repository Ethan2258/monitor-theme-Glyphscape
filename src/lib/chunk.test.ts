/// <reference types="node" />
import assert from "node:assert/strict"
import { chunk, persist } from "./chunk.ts"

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

// A scene waits its engine out: asked for again until it comes, handed over
// once, at once where it is here already, and never after it was given up.
{
  let tries = 0
  const engine = chunk(async () => {
    if (++tries < 3) throw new TypeError("Failed to fetch dynamically imported module")
    return "engine"
  })
  const got: string[] = []
  persist(engine, (e) => got.push(e), 1)
  for (let i = 0; !got.length && i < 200; i++) await new Promise((r) => setTimeout(r, 2))
  assert.deepEqual([got, tries], [["engine"], 3])
  persist(engine, (e) => got.push(e), 1)
  assert.equal(got.length, 2, "at once")

  // Fetched for something else meanwhile, as by opening the scene menu, it is
  // handed over then rather than at the next try.
  let up = false
  const elsewhere = chunk(async () => {
    if (!up) throw new TypeError("gone")
    return "engine"
  })
  const late: string[] = []
  persist(elsewhere, (e) => late.push(e), 60_000)
  await new Promise((r) => setTimeout(r, 2))
  up = true
  await elsewhere.load()
  await new Promise((r) => setTimeout(r, 2))
  assert.deepEqual(late, ["engine"])

  let asked = 0
  const never = chunk<string>(async () => {
    asked++
    throw new TypeError("gone")
  })
  const stop = persist(never, () => assert.fail("given up"), 1)
  await new Promise((r) => setTimeout(r, 2))
  stop()
  const was = asked
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(asked, was, "no more once stopped")
}
console.log("chunk 校验通过")
