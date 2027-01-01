import { useSyncExternalStore } from "react"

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
