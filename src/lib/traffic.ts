import type { Node } from "./api.ts"
import { daysUntil } from "./format.ts"

/** This period's raw usage. Older hubs leave the billing rule to the theme. */
export function monthUsage(node: Node): number {
  if (typeof node.month_used === "number") return node.month_used
  const { month_rx: rx, month_tx: tx } = node
  switch (node.traffic_mode) {
    case "up":
      return tx
    case "down":
      return rx
    case "max":
      return Math.max(rx, tx)
    default:
      return rx + tx
  }
}

export type TrafficReset = {
  /** Human-readable monthly reset schedule, e.g. "每月 15 号" or "每月 15 号 08:00". */
  rule: string
  /** Next reset calendar date in YYYY-MM-DD (clamped on short months). */
  nextDate: string
  /** Whole calendar days until `nextDate`, or null when past/indeterminate across timezones. */
  days: number | null
  /** Start date of the current billing period in YYYY-MM-DD. */
  periodStart: string
  /** Provider billing timezone when exposed by the hub (empty when omitted). */
  zone: string
}

const pad2 = (n: number) => String(n).padStart(2, "0")

function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

/** The reset day in `month` (1..12) of `year`, clamped to the month's last day. */
function resetIn(year: number, month: number, resetDay: number): string {
  const day = Math.min(resetDay, lastDayOfMonth(year, month))
  return `${year}-${pad2(month)}-${pad2(day)}`
}

/** Exact port of Monitor hub's `period_start`: start of the billing period holding `(year, month, day)`. */
function periodStartFor(year: number, month: number, day: number, resetDay: number): { y: number; m: number; date: string } {
  const thisDay = Math.min(resetDay, lastDayOfMonth(year, month))
  if (day >= thisDay) return { y: year, m: month, date: resetIn(year, month, resetDay) }
  const pm = month === 1 ? 12 : month - 1
  const py = month === 1 ? year - 1 : year
  return { y: py, m: pm, date: resetIn(py, pm, resetDay) }
}

/**
 * Computes a node's monthly traffic reset schedule and next reset date using
 * the hub's own `month_start` and `traffic_reset_day` rules. Returns null when
 * `traffic_reset_day` is missing or out of 1..31.
 */
export function trafficReset(
  node: Pick<Node, "traffic_reset_day" | "month_start" | "traffic_reset_time" | "billing_timezone">,
  now = Date.now(),
): TrafficReset | null {
  const resetDay = node.traffic_reset_day
  if (!Number.isInteger(resetDay) || resetDay < 1 || resetDay > 31) return null

  const today = new Date(now)
  const fallback = () => periodStartFor(today.getFullYear(), today.getMonth() + 1, today.getDate(), resetDay)

  let py: number
  let pm: number
  let periodStart: string
  const match = typeof node.month_start === "string" ? node.month_start.match(/^(\d{4})-(\d{2})-(\d{2})$/) : null
  if (match && Number(match[2]) >= 1 && Number(match[2]) <= 12) {
    py = Number(match[1])
    pm = Number(match[2])
    periodStart = node.month_start
  } else {
    const p = fallback()
    py = p.y
    pm = p.m
    periodStart = p.date
  }

  const nextOf = (y: number, m: number) => {
    const ny = m === 12 ? y + 1 : y
    const nm = m === 12 ? 1 : m + 1
    return resetIn(ny, nm, resetDay)
  }

  let nextDate = nextOf(py, pm)
  let rawDays = daysUntil(nextDate, now)
  // Guard against stale snapshots (>1 day behind local calendar, allowing -1 for timezone offsets).
  if (rawDays !== null && rawDays < -1) {
    const p = fallback()
    periodStart = p.date
    nextDate = nextOf(p.y, p.m)
    rawDays = daysUntil(nextDate, now)
  }

  let clock = ""
  if (typeof node.traffic_reset_time === "number" && Number.isFinite(node.traffic_reset_time) && node.traffic_reset_time > 0 && node.traffic_reset_time < 86_400) {
    const sec = Math.floor(node.traffic_reset_time)
    const hh = pad2(Math.floor(sec / 3600))
    const mm = pad2(Math.floor((sec % 3600) / 60))
    const ss = sec % 60
    clock = ss ? `${hh}:${mm}:${pad2(ss)}` : `${hh}:${mm}`
  }

  return {
    rule: `每月 ${resetDay} 号${clock ? ` ${clock}` : ""}`,
    nextDate,
    days: rawDays !== null && rawDays >= 0 ? rawDays : null,
    periodStart,
    zone: node.billing_timezone?.trim() ?? "",
  }
}
