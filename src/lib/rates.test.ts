/// <reference types="node" />
import assert from "node:assert/strict"
import { current, fetchRates } from "./rates.ts"

// Monday morning with only the ECB answering: its newest day is Friday.
const now = new Date(2026, 11, 21, 9, 0).getTime()
const friday = { cny: { USD: 7 }, date: "2026-12-18", live: true }
assert.equal(current({ ...friday, at: now - 10 * 60_000 }, now), true, "asked ten minutes ago")
assert.equal(current({ ...friday, at: now - 61 * 60_000 }, now), false, "an hour on, asked again")
assert.equal(current({ ...friday, date: "2026-12-20", at: now - 3 * 3_600_000 }, now), true, "yesterday's rates are the newest")
assert.equal(current({ ...friday, date: "2026-12-20", at: now - 7 * 3_600_000 }, now), false)
// The hourly look lands a little under an hour after the last answer.
assert.equal(current({ ...friday, at: now - 59.9 * 60_000 }, now), false, "the hourly look is not skipped")

// With every source out of reach, a return to the tab does not ask all three
// again each time.
{
  let asked = 0
  globalThis.fetch = (async () => {
    asked++
    throw new TypeError("Failed to fetch")
  }) as unknown as typeof fetch
  assert.equal(await fetchRates(now), null)
  assert.equal(await fetchRates(now + 60_000), null)
  assert.equal(asked, 3)
  await fetchRates(now + 11 * 60_000)
  assert.equal(asked, 6, "but later it does")
}
console.log("rates 校验通过")
