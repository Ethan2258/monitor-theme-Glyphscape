import { lazy, Suspense, useEffect, useState, type ComponentType, type ReactNode } from "react"

import type { Chunk } from "@/lib/chunk"

/**
 * A component drawn from a file fetched after the page (`chunk`). `waiting`
 * holds its place until the file is here; `failed` stands there when it cannot
 * be had, with the way to ask again. Left to `lazy` alone, a file that failed
 * to arrive -- the network down for a moment, the theme upgraded under an open
 * tab -- took the whole page with it.
 *
 * The component drawn is settled when the place is first filled: picked anew on
 * each render, the switch from `lazy` to the file's own component mounted the
 * part a second time at the next push, and it lost its state.
 */
export function late<P extends object>(file: Chunk<ComponentType<P>>, waiting: ReactNode, failed: (retry: () => void) => ReactNode) {
  function Again(props: P) {
    const [state, setState] = useState<"waiting" | "ready" | "failed">(() => (file.ready() ? "ready" : "waiting"))
    useEffect(() => {
      if (state !== "waiting") return
      let active = true
      file.load().then(
        () => active && setState("ready"),
        () => active && setState("failed"),
      )
      return () => {
        active = false
      }
    }, [state])
    const Part = file.ready()
    if (state === "ready" && Part) return <Part {...props} />
    return state === "failed" ? failed(() => setState("waiting")) : waiting
  }
  const First = lazy<ComponentType<P>>(() => file.load().then((Part) => ({ default: Part }), () => ({ default: Again })))
  return function Late(props: P) {
    const [Part] = useState<ComponentType<P>>(() => file.ready() ?? (First as unknown as ComponentType<P>))
    return (
      <Suspense fallback={waiting}>
        <Part {...props} />
      </Suspense>
    )
  }
}
