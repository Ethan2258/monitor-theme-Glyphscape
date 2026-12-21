/// <reference types="node" />
import assert from "node:assert/strict"
import { history } from "./api.ts"
import { acquireDetailHistory } from "./detail-cache.ts"

// A page opened just as its dropped prefetch leaves the queue asks again. It
// joined the dropped request instead, whose `Unwanted` the page ignores, and
// stood on its skeleton for good.
const started: string[] = []
const gates: (() => void)[] = []
let opened: ReturnType<typeof acquireDetailHistory> | undefined
globalThis.fetch = (async (url: string) => {
  started.push(url)
  // Started by the queue in the same breath as it drops the prefetch before it.
  if (url === "/api/next") opened = acquireDetailHistory(1, "resources", 6)
  await new Promise<void>((r) => gates.push(r))
  return { ok: true, status: 200, json: async () => ({ metrics: [], ping: [], probes: {} }) }
}) as unknown as typeof fetch

const busy = [history("/a"), history("/b")]
const prefetch = acquireDetailHistory(1, "resources", 6)
const next = history("/next", { rank: "high" })
prefetch.release()
const dropped = assert.rejects(prefetch.promise)
const pump = setInterval(() => gates.splice(0).forEach((open) => open()), 1)
await Promise.all([...busy, next, dropped])
assert.ok(opened)
assert.deepEqual((await opened.promise).metrics, [])
clearInterval(pump)
assert.equal(started.filter((u) => u.startsWith("/api/nodes/1/")).length, 1)
console.log("detail-cache 校验通过")
