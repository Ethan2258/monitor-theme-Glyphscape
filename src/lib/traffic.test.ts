import assert from "node:assert/strict"

import type { Node } from "./api.ts"
import { monthUsage, trafficReset } from "./traffic.ts"

const baseNode = (over: Partial<Node> = {}): Node => ({
  id: 1, name: "n", sort: 1, public: true, online: true, country: "JP",
  last_seen: 0, metrics: null, os: "", kernel: "", arch: "", virt: "",
  cpu_name: "", cpu_cores: 1, mem_total: 1, swap_total: 0, disk_total: 1,
  agent_version: "", price: 0, currency: "CNY", billing_cycle: "monthly",
  expires_at: null, traffic_limit: 0, traffic_mode: "sum", traffic_reset_day: 1,
  total_rx: 0, total_tx: 0, month_rx: 300, month_tx: 700, month_start: "2026-12-01",
  day_rx: 0, day_tx: 0,
  ...over,
})

// monthUsage respects traffic_mode and prefers hub-provided month_used.
assert.equal(monthUsage(baseNode({ traffic_mode: "sum" })), 1000)
assert.equal(monthUsage(baseNode({ traffic_mode: "up" })), 700)
assert.equal(monthUsage(baseNode({ traffic_mode: "down" })), 300)
assert.equal(monthUsage(baseNode({ traffic_mode: "max" })), 700)
assert.equal(monthUsage(baseNode({ traffic_mode: "sum", month_used: 42 })), 42)

// Mid-month reset and year rollover.
const dec19 = Date.parse("2026-12-19T12:00:00")
assert.deepEqual(
  trafficReset({ traffic_reset_day: 15, month_start: "2026-12-15" }, dec19),
  { rule: "每月 15 号", nextDate: "2027-01-15", days: 27, periodStart: "2026-12-15", zone: "" },
)
assert.deepEqual(
  trafficReset({ traffic_reset_day: 1, month_start: "2026-12-01" }, dec19),
  { rule: "每月 1 号", nextDate: "2027-01-01", days: 13, periodStart: "2026-12-01", zone: "" },
)

// Short-month clamping (non-leap Feb 28, leap Feb 29, 30-day April).
assert.equal(
  trafficReset({ traffic_reset_day: 31, month_start: "2026-01-31" }, Date.parse("2026-02-10T12:00:00"))?.nextDate,
  "2026-02-28",
)
assert.equal(
  trafficReset({ traffic_reset_day: 31, month_start: "2028-01-31" }, Date.parse("2028-02-10T12:00:00"))?.nextDate,
  "2028-02-29",
)
assert.equal(
  trafficReset({ traffic_reset_day: 31, month_start: "2026-03-31" }, Date.parse("2026-04-05T12:00:00"))?.nextDate,
  "2026-04-30",
)

// Optional clock time and timezone from authenticated panel responses.
assert.equal(
  trafficReset({ traffic_reset_day: 15, month_start: "2026-12-15", traffic_reset_time: 0 }, dec19)?.rule,
  "每月 15 号",
)
assert.equal(
  trafficReset({ traffic_reset_day: 15, month_start: "2026-12-15", traffic_reset_time: 8 * 3600 }, dec19)?.rule,
  "每月 15 号 08:00",
)
assert.deepEqual(
  trafficReset({ traffic_reset_day: 15, month_start: "2026-12-15", traffic_reset_time: 8 * 3600 + 30 * 60 + 5, billing_timezone: "America/Los_Angeles" }, dec19),
  { rule: "每月 15 号 08:30:05", nextDate: "2027-01-15", days: 27, periodStart: "2026-12-15", zone: "America/Los_Angeles" },
)

// Empty month_start fallback and stale snapshot advancement.
assert.deepEqual(
  trafficReset({ traffic_reset_day: 25, month_start: "" }, dec19),
  { rule: "每月 25 号", nextDate: "2026-12-25", days: 6, periodStart: "2026-11-25", zone: "" },
)
assert.deepEqual(
  trafficReset({ traffic_reset_day: 1, month_start: "1999-01-01" }, dec19),
  { rule: "每月 1 号", nextDate: "2027-01-01", days: 13, periodStart: "2026-12-01", zone: "" },
)

// Invalid reset day returns null.
assert.equal(trafficReset({ traffic_reset_day: 0, month_start: "2026-12-01" }, dec19), null)
assert.equal(trafficReset({ traffic_reset_day: 32, month_start: "2026-12-01" }, dec19), null)

console.log("traffic 校验通过")
