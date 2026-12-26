// The rows of a card: what each says, and that it fits its column (ledger.ts). Run with `npm test`.
import assert from "node:assert/strict"
import type { Node } from "./api.ts"
import { readings } from "./ledger.ts"
import { size } from "./format.ts"

const MB = 1024 ** 2
const GB = 1024 ** 3
const TB = 1024 ** 4
const metrics = { cpu: 0.3, load: [0.03, 0.03, 0], mem_used: 523.78 * MB, mem_total: 939.71 * MB, disk_used: 1.12 * GB, disk_total: 39.26 * GB }
const make = (patch: Partial<Node> = {}): Node => ({
  id: 1, name: "n", online: true, cpu_cores: 2, mem_total: 939.71 * MB, disk_total: 39.26 * GB, month_rx: 0, month_tx: 0,
  traffic_limit: 0, traffic_mode: "sum", metrics, ...patch,
}) as Node

// What a thing holds, as short as it can be said: a plan is "500 GB", not "500.00 GB".
assert.equal(size(500 * GB), "500 GB")
assert.equal(size(TB), "1 TB")
assert.equal(size(1.5 * TB), "1.5 TB")
assert.equal(size(939.71 * MB), "940 MB")
assert.equal(size(39.26 * GB), "39.3 GB")
assert.equal(size(4.85 * GB), "4.85 GB")
assert.equal(size(10 * GB), "10 GB")
assert.equal(size(100 * GB), "100 GB")
assert.equal(size(1e12, 1000), "1 TB")
assert.equal(size(0), "0 B")

// A row: how full, of how much; the exact amounts are in its hint.
const rows = readings(make({ traffic_limit: TB, month_rx: 802 * MB }))
assert.deepEqual(rows.map((r) => r.label), ["CPU", "内存", "硬盘", "流量"])
assert.deepEqual(rows.map((r) => r.figure), ["0.3\u00a0%", "56\u00a0%", "2.9\u00a0%", "0.1\u00a0%"])
assert.deepEqual(rows.map((r) => r.of), ["2 核", "940 MB", "39.3 GB", "1 TB"])
assert.equal(rows[0].hint, "CPU 2 核\n负载 0.03 0.03 0.00")
assert.equal(rows[1].hint, "内存 523.78 / 939.71 MB")
assert.equal(rows[2].hint, "硬盘 1.12 / 39.26 GB")
assert.equal(rows[3].hint, "本期流量 802 MB / 1.00 TB")

// Without a limit there is no "how full": what has been used, and no bar.
const free = readings(make({ month_rx: 96.5 * GB }))[3]
assert.equal(free.pct, null)
assert.equal(free.figure, "已用 96.5 GB")
assert.equal(free.of, "")
assert.equal(free.open, true)
assert.ok(rows.every((r) => !r.open))

// In the plan's own base.
assert.equal(readings(make({ traffic_limit: 5e11, traffic_base: 1000, month_rx: 5.42e11 }))[3].of, "500 GB")

// Red once there is no room, amber where a filter counts from a lower share, else quiet.
const tone = (share: number) => readings(make({ traffic_limit: 100 * GB, month_rx: share * GB }))[3].tone
assert.deepEqual([79, 80, 89, 90, 108].map(tone), ["", "warn", "warn", "hot", "hot"])
const memory = (share: number) => readings(make({ metrics: { ...metrics, mem_used: share, mem_total: 100 } as Node["metrics"] }))[1].tone
assert.deepEqual([56, 89, 90].map(memory), ["", "", "hot"])

// Nothing reported: a dash, and still what it has.
const quiet = readings(make({ online: false, metrics: null as unknown as Node["metrics"], traffic_limit: TB, month_rx: TB / 4 }))
assert.deepEqual(quiet.map((r) => r.figure), ["—", "—", "—", "25\u00a0%"])
assert.deepEqual(quiet.map((r) => r.of), ["2 核", "940 MB", "39.3 GB", "1 TB"])
assert.equal(quiet[0].hint, "CPU 2 核")
assert.equal(quiet[1].hint, "内存 940 MB")

// Of nothing known, nothing is claimed: not "0.0 %" of "0 B".
const bare = readings(make({ cpu_cores: 0, mem_total: 0, disk_total: 0, metrics: { ...metrics, mem_total: 0, disk_total: 0 } as Node["metrics"] }))
assert.deepEqual(bare.slice(0, 3).map((r) => [r.pct, r.figure, r.of]), [[0.3, "0.3\u00a0%", ""], [null, "—", ""], [null, "—", ""]])
assert.deepEqual(bare.slice(0, 3).map((r) => r.hint), ["CPU\n负载 0.03 0.03 0.00", "内存：没有上报总量", "硬盘：没有上报总量"])

// A push that leaves the size out is counted against the one the hub keeps.
const kept = make({ mem_total: 4 * GB, metrics: { ...metrics, mem_total: 0, mem_used: GB } as Node["metrics"] })
assert.deepEqual([readings(kept)[1].pct, readings(kept)[1].of], [25, "4 GB"])

// The hint counts in the plan's own base too.
assert.equal(readings(make({ traffic_limit: 5e11, traffic_base: 1000, month_rx: 5.42e11 }))[3].hint, "本期流量 542.00 / 500.00 GB")

// Every figure and every amount fits its column, whatever the machine: at most
// six characters and seven.
for (const base of [1000, 1024]) {
  for (let n = 1; n < 1e15; n *= 1.37) {
    assert.ok(size(n, base).length <= 7, `${n}: ${size(n, base)}`)
  }
}
for (let n = 0.001; n < 1e7; n *= 1.07) {
  const { figure } = readings(make({ traffic_limit: 100 * GB, month_rx: n * GB }))[3]
  assert.ok(figure.length <= 6, `${n}: ${figure}`)
}

console.log("ledger 校验通过")
