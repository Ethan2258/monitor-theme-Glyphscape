/// <reference types="node" />
// The operator's settings as the hub answers, refuses, or cannot be reached. Run with `npm test`.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { registerHooks } from "node:module"

const here = (file: string) => new URL(file, import.meta.url).href
registerHooks({
  resolve: (name, context, next) => (name.startsWith("@/lib/") ? { url: here(`./${name.slice(6)}.ts`), shortCircuit: true } : next(name, context)),
  load: (url, context, next) =>
    url === here("../../theme.json") ? { format: "module", source: `export default ${readFileSync(new URL(url), "utf8")}`, shortCircuit: true } : next(url, context),
})
const kept = new Map<string, string>()
Object.assign(globalThis, { localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) } })

/** What the hub answers: a status, or nothing gets through at all. */
let answer: number | "offline" = 200
let asked = 0
globalThis.fetch = (async () => {
  asked++
  if (answer === "offline") throw new TypeError("Failed to fetch")
  return { ok: answer === 200, status: answer, headers: new Headers(), text: async () => "", json: async () => ({ scene: "wraith", show_price: false, ping_hours: 5 }) }
}) as unknown as typeof fetch

const config = await import("./config.ts")

// Without an answer the page stands on the defaults, and knows to ask again; a hub from before there were settings has none to give.
answer = 404
assert.deepEqual([await config.loadConfig(), config.configLost], [config.DEFAULTS, false])
for (const down of ["offline", 502] as const) {
  answer = down
  assert.deepEqual([await config.loadConfig(), config.configLost], [config.DEFAULTS, true], `${down}`)
}
// Once there is one, it is kept for the next time there is not. A value that does not fit counts as never saved.
answer = 200
const saved = { ...config.DEFAULTS, scene: "wraith", show_price: false }
assert.deepEqual([await config.loadConfig(), config.configLost], [saved, false])
answer = "offline"
assert.deepEqual([await config.loadConfig(), config.configLost], [saved, true])
// Asked again while one is still out, it is the same question.
asked = 0
await Promise.all([config.loadConfig(), config.loadConfig()])
assert.equal(asked, 1)
await config.loadConfig()
assert.equal(asked, 2)
console.log("config 校验通过")
