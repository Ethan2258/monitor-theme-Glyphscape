import type { Node } from "./api.ts"
import { HOT, TRAFFIC_WARN } from "./filter.ts"
import { loads, pair, percent, share, size, trafficBytes } from "./format.ts"
import { monthUsage } from "./traffic.ts"

/**
 * One row of a card: what it is, how full, and of how much. "56 % 940 MB" says
 * what "56 %", "523.78" and "939.71 MB" said in three figures; the exact
 * amounts are in the row's hint, and on the node's page.
 */
export type Reading = {
  label: string
  /** The length of the bar; null leaves the track empty. */
  pct: number | null
  figure: string
  of: string
  hint: string
  tone: "" | "warn" | "hot"
  /** No ceiling to fill: no bar at all. */
  open: boolean
}

function row(label: string, pct: number | null, of: string, hint: string, warn?: number): Reading {
  const tone = pct === null ? "" : pct >= HOT ? "hot" : warn !== undefined && pct >= warn ? "warn" : ""
  return { label, pct, figure: pct === null ? "—" : share(pct), of, hint, tone, open: false }
}

/** Memory or disk. One whose size was never reported says nothing: "0.0 %" of "0 B" read as a machine at rest. */
function room(label: string, used: number | undefined, total: number): Reading {
  if (!(total > 0)) return row(label, null, "", label)
  return used === undefined
    ? row(label, null, size(total), `${label} ${size(total)}`)
    : row(label, percent(used, total), size(total), `${label} ${pair(used, total)}`)
}

/** What the machine uses now, of what it has: the first four rows of its card. */
export function readings(node: Node): Reading[] {
  const m = node.metrics
  const used = monthUsage(node)
  const { traffic_limit: limit, traffic_base: base } = node
  const cores = node.cpu_cores > 0 ? `${node.cpu_cores} 核` : ""
  return [
    row("CPU", m ? m.cpu : null, cores, `${`CPU ${cores}`.trim()}${m ? `\n负载 ${loads(m.load)}` : ""}`),
    // The hub keeps a silent node's sizes, whatever it last reported of their use.
    room("内存", m?.mem_used, m?.mem_total || node.mem_total),
    room("硬盘", m?.disk_used, m?.disk_total || node.disk_total),
    limit > 0
      ? row("流量", percent(used, limit), size(limit, base), `本期流量 ${pair(used, limit, base)}`, TRAFFIC_WARN)
      : { label: "流量", pct: null, figure: `已用 ${trafficBytes(used, base)}`, of: "", hint: "本期流量，套餐不限量", tone: "", open: true },
  ]
}
