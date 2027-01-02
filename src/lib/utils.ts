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

/** `v`, in CSS px, moved to the nearest edge between two pixels of the screen. */
export const toPixel = (v: number, ratio: number) => Math.round(v * ratio) / ratio

/** The list's heading (NodeList), past the countries where those stand over it; where the list goes, until there is one. */
export const listHead = () => document.getElementById("list") ?? document.getElementById("nodes")
/** Focus there: for a control about to remove itself, with which it fell to the top of the document. */
export const focusList = () => listHead()?.focus({ preventScroll: true })
/** To the list of nodes, focus with it: the next Tab goes on from there. */
export function showList() {
  focusList()
  listHead()?.scrollIntoView({ block: "start" })
}
