/**
 * The hub's clock, as far as the browser's is off it. History comes stamped by
 * the hub: read against a browser ten minutes fast, the newest latency samples
 * were already "old", and a node page beside them said otherwise.
 *
 * Learnt from the live list, where `last_seen + last_seen_ago` is the hub's own
 * now, in whole seconds. That and the time in transit make it good to a few
 * seconds, so an offset under `SLACK` counts as none, and one that moves by
 * less keeps its value.
 */
const SLACK = 5_000
let offset = 0

export function learnClock(nodes: { last_seen: number; last_seen_ago?: number | null }[]) {
  const node = nodes.find((n) => n.last_seen > 0 && typeof n.last_seen_ago === "number")
  if (!node) return
  const next = (node.last_seen + node.last_seen_ago!) * 1000 - Date.now()
  if (Math.abs(next) < SLACK) offset = 0
  else if (Math.abs(next - offset) >= SLACK) offset = next
}

/** What to add to the browser's time (ms) for the hub's. */
export const hubOffset = () => offset

/** Now by the hub's clock, in ms. */
export const hubNow = () => Date.now() + offset
