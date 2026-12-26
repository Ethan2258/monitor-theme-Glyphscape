import { useEffect, useRef } from "react"

/**
 * What the list page was made of when this browser last left it. The page draws
 * itself with this at once, blanks where the figures go, and only fills them in
 * when the hub has answered: it used to say 加载中 in the middle of an empty
 * page and then be drawn a second time, whole.
 *
 * Counts and the site's name, nothing of any node. The heights are of one
 * window, `width` wide, and one scene; without them the frame stands at its own.
 */
export type Frame = { name: string; cards: number; strips: number; regions: number; priced: boolean; size?: Size }

/** What takes its height from what is in it, by its `data-frame`. */
const PARTS = ["head", "lead", "stats", "chips", "bar", "title", "card", "list"] as const
export type Size = { width: number; scene: string; view: string } & Record<(typeof PARTS)[number], number>

/** The frame to draw, while there is nothing yet to draw the page with; `failed` once the hub has answered with an error. */
export type Waiting = { frame: Frame; size?: Size; failed: boolean }

/** For a browser that has not been here before. */
const FIRST: Frame = { name: "", cards: 4, strips: 3, regions: 4, priced: true }
const KEY = "inkpond:frame"

const like = (value: unknown, model: object) =>
  !!value && typeof value === "object" && Object.entries(model).every(([key, of]) => typeof (value as Record<string, unknown>)[key] === typeof of)

const sizeOf = (scene: string, view: string, height: (part: string) => number) =>
  ({ width: innerWidth, scene, view, ...Object.fromEntries(PARTS.map((part) => [part, height(part)])) }) as Size

export function readFrame(): Frame {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? "null")
    if (like(kept, FIRST)) return kept as Frame
  } catch {
    // Storage closed, or not ours to read.
  }
  return FIRST
}

/** Its heights, where they are of a window and a page like this one. */
export function sizeFor({ size }: Frame, scene: string, view: string): Size | undefined {
  const same = size?.width === innerWidth && size.scene === scene && size.view === view
  return same && like(size, sizeOf(scene, view, () => 0)) ? size : undefined
}

const heightOf = (part: string) => document.querySelector(`[data-frame=${part}]`)?.getBoundingClientRect().height ?? 0

/** The page on show: null for one the frame is not of, and false for one nothing may be kept of, nor of an earlier look at it. */
type Page = (Omit<Frame, "size" | "strips"> & Pick<Size, "scene" | "view">) | null | false

export function keepFrame(page: Page) {
  if (page === null) return
  try {
    if (!page) return localStorage.removeItem(KEY)
    const { scene, view, ...counts } = page
    // Of the first card that has any: how many probes a node has only its history says.
    const strips = document.querySelector("[data-frame=card] [data-ping-open]")?.childElementCount ?? readFrame().strips
    localStorage.setItem(KEY, JSON.stringify({ ...counts, strips, size: sizeOf(scene, view, heightOf) } satisfies Frame))
  } catch {
    // Then the next visit starts as the first one did.
  }
}

/** Keeps `page` as the tab is hidden or the page left. */
export function useFrame(page: Page) {
  const last = useRef(page)
  useEffect(() => {
    last.current = page
  })
  useEffect(() => {
    const keep = () => keepFrame(last.current)
    const hidden = () => {
      if (document.hidden) keep()
    }
    document.addEventListener("visibilitychange", hidden)
    addEventListener("pagehide", keep)
    return () => {
      document.removeEventListener("visibilitychange", hidden)
      removeEventListener("pagehide", keep)
    }
  }, [])
}
