import { clsx, type ClassValue } from "clsx"

/**
 * Class names joined, the false and empty ones dropped. No conflict merging:
 * tailwind-merge was 27 kB of the first load for four components whose
 * defaults callers overrode, and those now take every contested property --
 * direction, gap, padding, colour, size -- from the caller instead. Two classes
 * for the same property on one element are a bug here, as their order in the
 * stylesheet, not in the attribute, decides.
 */
export function cn(...inputs: ClassValue[]) {
  return clsx(inputs)
}

/** To the list of nodes, focus with it: the next Tab goes on from there. */
export function showList() {
  const list = document.getElementById("nodes")
  list?.focus({ preventScroll: true })
  list?.scrollIntoView({ block: "start" })
}
