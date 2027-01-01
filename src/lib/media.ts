import { useLayoutEffect, useSyncExternalStore } from "react"

import { focusList } from "@/lib/utils"

/** Below Tailwind's `lg`: one column, the countries over the list and the globe beneath it. */
export const STACKED = matchMedia("(max-width: 63.9375rem)")

/** Below Tailwind's `sm`: a phone, where the list's controls take as few rows as they can. */
export const PHONE = matchMedia("(max-width: 39.9375rem)")

/**
 * Whether `media` matches, for what is mounted by it rather than styled: a view
 * hidden with CSS is still drawn anew on every push. Widths in rem, as Tailwind's
 * are: in px, a visitor with a larger default font got one side of a layout
 * without the other.
 */
export function useMedia(media: MediaQueryList): boolean {
  return useSyncExternalStore(
    (notify) => {
      media.addEventListener("change", notify)
      return () => media.removeEventListener("change", notify)
    },
    () => media.matches,
  )
}

/** What a control is known by: its name, and that of the group it is in. */
const nameOf = (el: Element) =>
  `${el.closest("[role=group]")?.getAttribute("aria-label")}/${el.getAttribute("aria-label") ?? el.textContent}`

/**
 * Keeps focus on the control it is on where the list's controls change places, at
 * `PHONE` and `STACKED`: there they are drawn anew, and a phone turned in the middle
 * of a search lost its field. Of one gone altogether, to the list's heading.
 */
export function useFocusKept() {
  // Before `useMedia` listens, whose listener draws them.
  useLayoutEffect(() => {
    const keep = () => {
      const was = document.activeElement
      if (!was || was === document.body) return
      // A choice in an open menu, which closes: the button it opens from.
      const control = was.closest("[role=menu]")?.parentElement?.querySelector("button") ?? was
      const name = nameOf(control)
      const caret = was instanceof HTMLInputElement ? ([was.selectionStart, was.selectionEnd] as const) : null
      requestAnimationFrame(() => {
        if (was.isConnected || document.activeElement !== document.body) return
        const now = [...document.querySelectorAll<HTMLElement>("main :is(button, input), .scene-band button")].find((el) => nameOf(el) === name)
        if (!now) return focusList()
        now.focus({ preventScroll: true })
        if (caret && now instanceof HTMLInputElement) now.setSelectionRange(...caret)
      })
    }
    for (const media of [PHONE, STACKED]) media.addEventListener("change", keep)
    return () => {
      for (const media of [PHONE, STACKED]) media.removeEventListener("change", keep)
    }
  }, [])
}
