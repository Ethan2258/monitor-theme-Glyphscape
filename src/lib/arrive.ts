import { useLayoutEffect, useRef, type RefObject } from "react"

const REDUCED = matchMedia("(prefers-reduced-motion: reduce)")

/**
 * Brings `el` in from an opacity of `from`: for what comes to a page already on
 * screen, a moment after the rest of it. Popping up one by one, the scene, the
 * globe, the strips and the line made a page that was drawn in half a second look
 * like one still loading at two.
 */
export function arrive(el: Element | null, from = 0) {
  if (!el || REDUCED.matches || document.hidden) return
  el.animate([{ opacity: from }, {}], { duration: 420, easing: "ease-out" })
}

/** The same for part of a component, once it is `here`; not where it was from the start. */
export function useArrival(ref: RefObject<Element | null>, here: boolean, from = 0) {
  const waited = useRef(!here)
  useLayoutEffect(() => {
    if (!here || !waited.current) return
    waited.current = false
    arrive(ref.current, from)
  }, [ref, here, from])
}
