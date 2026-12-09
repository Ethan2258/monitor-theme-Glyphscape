/// <reference types="node" />
import assert from "node:assert/strict"
import type { Node } from "./api.ts"
import { hasStatus, isSortKey, sortNodes } from "./filter.ts"

const make = (id: number, sort = id): Node => ({ id, sort, name: `n${id}` } as Node)

assert.equal(isSortKey("ping"), true)
assert.equal(isSortKey("unknown"), false)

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
