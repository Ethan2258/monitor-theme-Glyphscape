import type { Node } from "./api.ts"
import { HOT, TRAFFIC_WARN } from "./filter.ts"
import { loads, pair, pct, percent, size, trafficBytes } from "./format.ts"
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

function row(label: string, share: number | null, of: string, hint: string, warn?: number): Reading {
  const tone = share === null ? "" : share >= HOT ? "hot" : warn !== undefined && share >= warn ? "warn" : ""
  return { label, pct: share, figure: share === null ? "—" : pct(share.toFixed(share < 10 ? 1 : 0)), of, hint, tone, open: false }
}

/** What the machine uses now, of what it has: the first four rows of its card. */
export function readings(node: Node): Reading[] {
  const m = node.metrics
  const used = monthUsage(node)
  const { traffic_limit: limit, traffic_base: base } = node
  const cores = `${node.cpu_cores} 核`
  // The hub keeps a silent node's sizes, whatever it last reported of their use.
  const memory = m?.mem_total || node.mem_total
  const disk = m?.disk_total || node.disk_total
  return [
    row("CPU", m ? m.cpu : null, cores, `CPU ${cores}${m ? `\n负载 ${loads(m.load)}` : ""}`),
    row("内存", m ? percent(m.mem_used, memory) : null, size(memory), `内存 ${m ? pair(m.mem_used, memory) : size(memory)}`),
    row("硬盘", m ? percent(m.disk_used, disk) : null, size(disk), `硬盘 ${m ? pair(m.disk_used, disk) : size(disk)}`),
    limit > 0
      ? row("流量", percent(used, limit), size(limit, base), `本期流量 ${pair(used, limit, base)}`, TRAFFIC_WARN)
      : { label: "流量", pct: null, figure: `已用 ${trafficBytes(used, base)}`, of: "", hint: "本期流量，套餐不限量", tone: "", open: true },
  ]
}
