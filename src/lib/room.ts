import type { Node } from "./api.ts"
import { percent } from "./format.ts"

/** Memory or disk as every view counts it: in use, of how much, how full. */
export type Room = {
  /** Undefined while the machine is silent. */
  used: number | undefined
  /** The hub keeps a silent machine's size; 0 where none was ever reported. */
  total: number
  /** Null where there is nothing to say: "0.0 %" of "0 B" read as a machine at rest. */
  pct: number | null
}

export function room(node: Pick<Node, "metrics" | "mem_total" | "disk_total">, of: "mem" | "disk"): Room {
  const m = node.metrics
  const used = m ? (of === "mem" ? m.mem_used : m.disk_used) : undefined
  const total = (of === "mem" ? m?.mem_total || node.mem_total : m?.disk_total || node.disk_total) || 0
  return { used, total, pct: used === undefined || !(total > 0) ? null : percent(used, total) }
}
