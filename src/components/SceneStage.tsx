import { useLayoutEffect, useRef, useState, type RefObject } from "react"

import { Pond } from "@/components/Pond"
import { Realm } from "@/components/Realm"
import type { SceneChoice } from "@/components/ThemeMenu"
import { arrive } from "@/lib/arrive"
import { canCrossFade, FADE } from "@/lib/palette"
import type { Fish } from "@/lib/pond"

const REDUCED = matchMedia("(prefers-reduced-motion: reduce)")
const EASE = "cubic-bezier(0.37, 0, 0.63, 1)"
const canvasIn = (host: Element | null) => host?.querySelector<HTMLCanvasElement>("canvas.pond, canvas.realm") ?? null

/**
 * Renders the active header scene (`Pond` or `Realm`) directly inside the hero
 * `.isolate` wrapper so `:has(> .realm)` keeps matching. When View Transitions
 * are supported (`transitionScene`), the browser cross-fades old and new scenes
 * as one compositor layer; otherwise a fixed-height canvas snapshot of the
 * outgoing scene fades out cleanly without stretching if `.tall-scene` toggles.
 */
export function SceneStage({ hostRef, late, scene, feed, fish }: {
  hostRef: RefObject<HTMLDivElement | null>
  /** Whether the page was up before it was known which scene it has. */
  late: boolean
  scene: SceneChoice
  feed: boolean
  fish: Fish
}) {
  const [rendered, setRendered] = useState<SceneChoice>(scene)
  const stillHostRef = useRef<HTMLDivElement>(null)
  const fadeEnter = useRef(false)
  const first = useRef(late)
  useLayoutEffect(() => {
    if (first.current) arrive(canvasIn(hostRef.current))
    first.current = false
  }, [hostRef])

  useLayoutEffect(() => {
    if (scene === rendered) return
    const host = hostRef.current
    const stillHost = stillHostRef.current
    const nativeCrossFade = canCrossFade()
    if (host && stillHost) {
      stillHost.replaceChildren()
      const live = canvasIn(host)
      if (!nativeCrossFade && !REDUCED.matches && live && live.width > 0 && live.height > 0 && live.offsetParent) {
        const still = document.createElement("canvas")
        still.width = live.width
        still.height = live.height
        still.getContext("2d")?.drawImage(live, 0, 0)
        still.className = live.classList.contains("realm") ? "scene-still-realm" : "scene-still-pond"
        // In a head of its own, which index.css lays the same over as the page's:
        // the realm's sides fade out with it rather than ending on a line.
        const head = document.createElement("div")
        head.className = "absolute inset-x-0 top-0 isolate"
        // As tall as it was drawn: by now `.tall-scene` has changed, and the live
        // canvas with it, which squashed the graves up into the text.
        head.style.height = `${(live.height * live.clientWidth) / live.width}px`
        head.append(still)
        stillHost.append(head)
        const anim = head.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE, easing: EASE, fill: "forwards" })
        let cleaned = false
        const cleanup = () => {
          if (cleaned) return
          cleaned = true
          head.remove()
        }
        anim.finished.then(cleanup, cleanup)
        setTimeout(cleanup, FADE + 100)
      }
    }
    fadeEnter.current = !nativeCrossFade && rendered === "off" && scene !== "off"
    // oxlint-disable-next-line react/set-state-in-effect
    setRendered(scene)
  }, [hostRef, rendered, scene])

  useLayoutEffect(() => {
    if (!fadeEnter.current || rendered === "off" || REDUCED.matches) return
    fadeEnter.current = false
    canvasIn(hostRef.current)?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE, easing: EASE })
  }, [hostRef, rendered])

  return (
    <>
      {rendered === "wraith" ? <Realm /> : rendered === "pond" ? <Pond feed={feed} fish={fish} /> : null}
      {/* Its foot faded: the one going may be taller than the head is now. */}
      <div ref={stillHostRef} className="pointer-events-none absolute inset-0 -z-2 overflow-hidden [mask-image:linear-gradient(to_bottom,#000_calc(100%-var(--foot)),transparent)]" aria-hidden />
    </>
  )
}
