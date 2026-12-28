import { useEffect, useState, type ComponentType, type ReactNode } from "react"

import { persist, type Chunk } from "@/lib/chunk"

/**
 * A component drawn from a file fetched after the page (`chunk`). `waiting`
 * holds its place until the file is here; `failed` stands there when it cannot
 * be had, with the way to ask again. A part without one, whose place has no room
 * for a button, is asked for over and over (`persist`). The part is told by `late`
 * whether anything stood in for it, so that it can come in gently.
 *
 * By hand rather than by `lazy` and Suspense, which hold a part back until 300 ms
 * after its stand-in was shown, though its file was here in 50; and with which a
 * file that failed to arrive -- the network down for a moment, the theme upgraded
 * under an open tab -- took the whole page with it.
 */
export function late<P extends object>(file: Chunk<ComponentType<P & { late?: boolean }>>, waiting: ReactNode, failed?: (retry: () => void) => ReactNode) {
  return function Late(props: P) {
    const [state, setState] = useState<"waiting" | "ready" | "failed">(() => (file.ready() ? "ready" : "waiting"))
    const [waited] = useState(state === "waiting")
    useEffect(() => {
      if (state !== "waiting") return
      if (!failed) return persist(file, () => setState("ready"))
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
    if (state === "ready" && Part) return <Part {...props} late={waited} />
    return state === "failed" ? failed!(() => setState("waiting")) : waiting
  }
}
