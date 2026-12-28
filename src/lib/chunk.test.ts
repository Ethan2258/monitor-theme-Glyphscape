/// <reference types="node" />
import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import { mock } from "node:test"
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

  // Coming back to the tab during a request that then fails is one failure, not
  // one for each return: the next try comes after `wait`, not many times that.
  {
    const page = new EventTarget()
    globalThis.addEventListener = page.addEventListener.bind(page) as typeof globalThis.addEventListener
    globalThis.removeEventListener = page.removeEventListener.bind(page) as typeof globalThis.removeEventListener
    let tries = 0
    const slow = chunk<string>(async () => {
      tries++
      await new Promise((r) => setTimeout(r, 10))
      throw new TypeError("gone")
    })
    const stop = persist(slow, () => assert.fail("never here"), 50)
    for (let i = 0; i < 5; i++) page.dispatchEvent(new Event("online"))
    await new Promise((r) => setTimeout(r, 30))
    assert.equal(tries, 1)
    await new Promise((r) => setTimeout(r, 170))
    assert.ok(tries >= 2, "tried again after the first wait")
    // At once as the connection is back, long before its wait is over.
    let asked = 0
    const off = persist(chunk<string>(async () => {
      asked++
      throw new TypeError("gone")
    }), () => assert.fail("never here"), 60_000)
    await new Promise((r) => setTimeout(r, 5))
    assert.equal(asked, 1)
    page.dispatchEvent(new Event("online"))
    await new Promise((r) => setTimeout(r, 5))
    assert.equal(asked, 2)
    off()
    stop()
    await new Promise((r) => setTimeout(r, 20))
    const last = tries
    page.dispatchEvent(new Event("online"))
    assert.equal(tries, last, "nothing listens once stopped")
  }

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

// One lost on the way is had a second later. The scene and the globe came five seconds
// after the rest of the page for a single file that did not get through.
{
  mock.timers.enable({ apis: ["setTimeout"] })
  const asked: number[] = []
  let now = 0
  const stop = persist(chunk<string>(async () => {
    asked.push(now)
    throw new TypeError("gone")
  }), () => assert.fail("never here"))
  for (; now < 200_000; now += 500) {
    for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r))
    mock.timers.tick(500)
  }
  stop()
  mock.timers.reset()
  const waits = asked.slice(1).map((at, i) => Math.round((at - asked[i]) / 1_000))
  assert.deepEqual(waits, [1, 2, 4, 8, 16, 32, 60, 60])
}

// Safari goes on answering for a file the page asked for ahead, and lost, with that
// loss, and sends nothing, until something else has had it: so it is had, first, by
// each try after a failure. As the connection was down as the page opened, it had
// neither globe nor logos, until it was loaded again twice.
{
  let down = true
  const had: string[] = []
  // Nor the panel's own, fetched ahead as well (admin.ts), which is none of these.
  const links = ["/assets/Globe-1.js", "/assets/OsIcon-1.js", "/admin/assets/index-1.js"].map((href) => ({ href }))
  const of = /^link\[rel=modulepreload\](?:\[href\^="(.*)"\])?$/
  Object.assign(globalThis, {
    document: { hidden: false, querySelectorAll: (what: string) => links.filter(({ href }) => of.test(what) && href.startsWith(of.exec(what)![1] ?? "")) },
    fetch: async (url: string, init?: RequestInit) => {
      assert.ok(init?.signal, "没有时限，断掉的连接会一直占着")
      if (down) throw new TypeError("Failed to fetch")
      had.push(url)
      return new Response("")
    },
  })
  let tries = 0
  const globe = chunk(async () => {
    tries++
    if (!had.includes("/assets/Globe-1.js")) throw new TypeError("Importing a module script failed.")
    return "globe"
  })
  await assert.rejects(globe.load())
  await assert.rejects(globe.load(), "还断着")
  down = false
  assert.equal(await globe.load(), "globe")
  assert.deepEqual([tries, had], [3, ["/assets/Globe-1.js", "/assets/OsIcon-1.js"]])
  // One that comes the first time has nothing else fetched for it.
  had.length = 0
  await chunk(async () => "tip").load()
  assert.deepEqual(had, [])
  delete (globalThis as { document?: unknown }).document
}
console.log("chunk 校验通过")

// Nothing goes through Suspense: once it has shown what stands in for a part, React
// holds the part back until 300 ms later, though its file is here (Late.tsx).
{
  const src = new URL("../", import.meta.url)
  for (const file of readdirSync(src, { recursive: true, encoding: "utf8" })) {
    if (!/\.tsx?$/.test(file) || file.endsWith(".test.ts")) continue
    const code = readFileSync(new URL(file.replaceAll("\\", "/"), src), "utf8").replace(/\/\*[^]*?\*\/|^\s*\/\/.*$/gm, "")
    assert.ok(!/\bSuspense\b|\blazy\b/.test(code), `${file} 用了 Suspense 或 lazy`)
  }
}
