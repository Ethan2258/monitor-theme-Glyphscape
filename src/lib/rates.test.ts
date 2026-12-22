/// <reference types="node" />
import assert from "node:assert/strict"
import { current } from "./rates.ts"

// Monday morning with only the ECB answering: its newest day is Friday.
const now = new Date(2026, 11, 21, 9, 0).getTime()
const friday = { cny: { USD: 7 }, date: "2026-12-18", live: true }
assert.equal(current({ ...friday, at: now - 10 * 60_000 }, now), true, "asked ten minutes ago")
assert.equal(current({ ...friday, at: now - 61 * 60_000 }, now), false, "an hour on, asked again")
assert.equal(current({ ...friday, date: "2026-12-20", at: now - 3 * 3_600_000 }, now), true, "yesterday's rates are the newest")
assert.equal(current({ ...friday, date: "2026-12-20", at: now - 7 * 3_600_000 }, now), false)
// The hourly look lands a little under an hour after the last answer.
assert.equal(current({ ...friday, at: now - 59.9 * 60_000 }, now), false, "the hourly look is not skipped")
console.log("rates 校验通过")
