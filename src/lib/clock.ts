import { useSyncExternalStore } from "react"

import { keepWithList, readKept } from "./admin.ts"

/**
 * The hub's clock, as far as the browser's is off it. History comes stamped by
 * the hub: read against a browser ten minutes fast, the newest latency samples
 * were already "old", and a node page beside them said otherwise.
 *
 * Learnt from the live list, where `last_seen + last_seen_ago` is the hub's own
 * now, in whole seconds. That and the time in transit make it good to a few
 * seconds, so an offset that moves by less than `SLACK` keeps its value, and
 * one that small to begin with counts as none. In that order: a hub five
 * seconds off otherwise went from none to five and back between pushes, and
 * every latency strip was worked out again each time.
 *
 * Kept with the list for the next page in the tab, whose strips are on screen
 * before a list has come to learn it from.
 */
const SLACK = 5_000
const KEY = "inkpond:clock"
let offset = Number(readKept(KEY)) || 0
keepWithList(KEY, () => offset || null)
const listeners = new Set<() => void>()
const subscribe = (notify: () => void) => {
  listeners.add(notify)
  return () => listeners.delete(notify)
}

export function learnClock(nodes: { last_seen: number; last_seen_ago?: number | null }[]) {
  const node = nodes.find((n) => n.last_seen > 0 && typeof n.last_seen_ago === "number")
  if (!node) return
  const next = (node.last_seen + node.last_seen_ago!) * 1000 - Date.now()
  if (Math.abs(next - offset) < SLACK) return
  offset = Math.abs(next) < SLACK ? 0 : next
  listeners.forEach((notify) => notify())
}

/** What to add to the browser's time (ms) for the hub's. */
export const hubOffset = () => offset

/** The same, for a component: history can arrive before the list the offset is learnt from. */
export const useHubOffset = () => useSyncExternalStore(subscribe, hubOffset)

/** Now by the hub's clock, in ms. */
export const hubNow = () => Date.now() + offset
