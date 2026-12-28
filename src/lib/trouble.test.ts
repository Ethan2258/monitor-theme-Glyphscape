// What the head of the page says is wrong, and with which machine (trouble.ts). Run with `npm test`.
import assert from "node:assert/strict"
import type { Node } from "./api.ts"
import { hasStatus } from "./filter.ts"
import { headlines, trouble, troubled } from "./trouble.ts"

const GB = 1e9
const make = (id: number, patch: Partial<Node> = {}): Node => ({
  id, name: `n${id}`, online: true, cpu_cores: 1, mem_total: 1024, month_rx: 0, month_tx: 0, traffic_limit: 0,
  traffic_mode: "sum", expires_at: null, expires_in: null, last_seen: 1, last_seen_ago: 0, ...patch,
}) as Node

assert.deepEqual(trouble(make(1)), [])
assert.deepEqual(troubled([make(1), make(2)]), [])

// The one the page missed: over its quota and a week from expiry, under a head
// that read "CPU 最高 5.5 %".
const halo = make(15, { traffic_limit: 500 * GB, month_rx: 200 * GB, month_tx: 341 * GB, expires_in: 7 })
assert.deepEqual(trouble(halo), [
  { text: "流量已用 108\u00a0%", tone: "hot" },
  { text: "7 天后到期", tone: "warn" },
])

// The same tones as the card's own meter and date.
const used = (share: number) => trouble(make(1, { traffic_limit: 100 * GB, month_rx: share * GB }))
assert.deepEqual(used(79), [])
assert.deepEqual(used(80), [{ text: "流量已用 80\u00a0%", tone: "warn" }])
assert.deepEqual(used(90), [{ text: "流量已用 90\u00a0%", tone: "hot" }])
// Nor further than its card writes it.
assert.deepEqual(used(18_432_000), [{ text: "流量已用 >999\u00a0%", tone: "hot" }])
assert.deepEqual(trouble(make(1, { expires_in: 8 })), [])
assert.deepEqual(trouble(make(1, { expires_in: 0 })), [{ text: "今天到期", tone: "warn" }])
assert.deepEqual(trouble(make(1, { expires_in: -2 })), [{ text: "已过期 2 天", tone: "hot" }])

// Gone quiet, and for how long; one never set up is not in trouble.
const off = (ago: number | null, patch: Partial<Node> = {}) => make(1, { online: false, last_seen_ago: ago, ...patch })
assert.deepEqual(trouble(off(30)), [{ text: "离线", tone: "hot" }])
assert.deepEqual(trouble(off(12 * 60)), [{ text: "离线 12 分", tone: "hot" }])
assert.deepEqual(trouble(off(3 * 86400 + 7200)), [{ text: "离线 3 天", tone: "hot" }])
assert.deepEqual(trouble(off(null, { cpu_cores: 0, mem_total: 0 })), [])

// The worst first -- offline, then red, then amber -- and otherwise in the list's order.
const soon = make(2, { expires_in: 3 })
const down = make(3, { online: false, last_seen_ago: 600 })
const lapsed = make(4, { expires_in: -1 })
const near = make(5, { expires_in: 5 })
assert.deepEqual(troubled([make(1), soon, halo, down, lapsed, near]).map((t) => t.node.id), [3, 15, 4, 2, 5])

// On the page, in the operator's order however the nodes came: by CPU, the names changed places every two seconds.
{
  const [a, b, c] = [make(8, { sort: 3, expires_in: 1 }), make(9, { sort: 1, expires_in: 2 }), make(10, { sort: 2, online: false, last_seen_ago: 600 })]
  for (const nodes of [[a, b, c], [c, b, a], [b, a, c]]) assert.deepEqual(headlines(nodes).map((t) => t.node.id), [10, 9, 8])
}

// Exactly the machines the list's own chips count, or the two would disagree.
for (const n of [make(1), halo, soon, down, lapsed, near, off(null, { cpu_cores: 0, mem_total: 0 }), make(6, { traffic_limit: 100, month_rx: 85 })])
  assert.equal(trouble(n).length > 0, (["offline", "traffic", "expiring"] as const).some((s) => hasStatus(n, s)), n.name)

// A hub from before `expires_in` leaves the count to the browser.
{
  const { expires_in: _, ...old } = make(7, { expires_at: "2000-01-01" })
  assert.match(trouble(old as Node)[0].text, /^已过期 \d+ 天$/)
}

console.log("trouble 校验通过")
