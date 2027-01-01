/// <reference types="node" />
import assert from "node:assert/strict"
import type { Node } from "./api.ts"
import type { Rates } from "./cost.ts"
import { chooseFilters, countRoom, countText, hasStatus, isSortKey, NO_FILTERS, sortNodes, type Filters } from "./filter.ts"
import { monthUsage } from "./traffic.ts"

const make = (id: number, sort = id): Node => ({ id, sort, name: `n${id}` } as Node)

assert.equal(isSortKey("ping"), true)
assert.equal(isSortKey("unknown"), false)

// The count beside the list's heading, and the room kept for the widest it gets: on a
// phone the search field stands next to it, and moved as a search narrowed the list.
// Two spaces, each a quarter of an em narrower than a digit (`.tnum`).
assert.equal(countText(9, 9), "9")
assert.equal(countText(3, 9), "3 / 9")
assert.equal(countText(0, 120), "0 / 120")
assert.equal(countRoom(9), "calc(5ch - 0.5em)")
assert.equal(countRoom(120), "calc(9ch - 0.5em)")

// Choices made one after another before the first is drawn: each carries only
// what it chose, so neither undoes the other, and going back to what is still
// on screen is a choice too.
{
  const after = (...choices: Parameters<typeof chooseFilters>[0][]) =>
    choices.reduce<Filters>((f, c) => chooseFilters(c)(f), NO_FILTERS)
  assert.deepEqual(after({ group: "A", region: null }, { query: "hk" }), { ...NO_FILTERS, group: "A", query: "hk" })
  assert.deepEqual(after({ group: "A", region: null }, { group: null, region: null }), NO_FILTERS)
  assert.deepEqual(after({ region: "JP" }, { group: "A", region: null }), { ...NO_FILTERS, group: "A" })
}

// Latency order: lowest ms first, then timeouts (Infinity), then nodes with no data,
// with the operator's default order breaking ties.
const nodes = [make(1), make(2), make(3), make(4), make(5)]
const ranks = new Map<number, number | null>([
  [1, 240],
  [2, Infinity],
  [3, 12],
  [4, 85],
])
assert.deepEqual(
  sortNodes(nodes, "ping", ranks).map((n) => n.id),
  [3, 4, 1, 2, 5],
)

// Price order: a month of each plan in yuan, not the amounts as written. ₩150,000
// for five years is ¥12.5 a month and ranks below $4.17 (¥29.6); a currency
// without a rate ranks with the unpriced, after every price that converts.
const rates: Rates = { cny: { USD: 7.1, KRW: 0.005, HKD: 0.91 }, date: "2026-12-09", live: false }
const priced = (id: number, price: number, currency: string, billing_cycle: string): Node =>
  ({ ...make(id), price, currency, billing_cycle } as Node)
const plans = [
  priced(1, 150000, "KRW", "60m"),
  priced(2, 50, "HKD", "monthly"),
  priced(3, 30, "CNY", "monthly"),
  priced(4, 49.99, "USD", "yearly"),
  priced(5, 10, "XYZ", "monthly"),
  priced(6, 0, "USD", "monthly"),
]
assert.deepEqual(sortNodes(plans, "price", undefined, rates).map((n) => n.id), [2, 3, 4, 1, 5, 6])

// The traffic warning counts what the plan meters, as the card shows it: a
// download-metered plan at 50 % of its quota is not warned about for its uploads.
const metered = { ...make(7), traffic_limit: 100, traffic_mode: "down", month_rx: 50, month_tx: 40 } as Node
assert.equal(monthUsage(metered), 50)
assert.equal(hasStatus(metered, "traffic"), false)
assert.equal(hasStatus({ ...metered, month_rx: 85 }, "traffic"), true)
assert.equal(monthUsage({ ...metered, traffic_mode: "max", month_tx: 90 }), 90)
assert.equal(monthUsage({ ...metered, month_used: 12 }), 12)

// Older hubs omit month_used. The warning and ordering must follow the same
// billing direction as the card, even when the sum has already hit the quota.
const older = { ...make(1), month_rx: 800, month_tx: 200, traffic_limit: 1000 }
assert.equal(hasStatus({ ...older, traffic_mode: "up" }, "traffic"), false)
assert.equal(hasStatus({ ...older, traffic_mode: "down" }, "traffic"), true)
assert.equal(hasStatus({ ...older, traffic_mode: "max", month_rx: 700 }, "traffic"), false)
assert.equal(hasStatus({ ...older, traffic_mode: "sum" }, "traffic"), true)
assert.equal(hasStatus({ ...older, traffic_mode: "sum", month_used: 0 }, "traffic"), false)
assert.deepEqual(sortNodes([
  { ...older, traffic_mode: "up" },
  { ...older, ...make(2), traffic_mode: "down" },
], "traffic").map((n) => n.id), [2, 1])

console.log("filter 校验通过")
