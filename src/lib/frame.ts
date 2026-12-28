import { useEffect } from "react"

import { keepWithList, readKept } from "./admin.ts"

/**
 * What the list page was made of when this browser last left it. The page draws
 * itself with this at once, blanks where the figures go, and only fills them in
 * when the hub has answered: it used to say 加载中 in the middle of an empty
 * page and then be drawn a second time, whole.
 *
 * Counts and the site's name, and of a node only how tall the head of its page
 * was. The heights are of one window, `width` wide, and one scene; without them
 * the frame stands at its own.
 */
export type Frame = { name: string; cards: number; strips: number; regions: number; priced: boolean; size?: Size; node?: Head }
/** The head of the last node's page to be left: by its name and its remark, it is one line or six. */
type Head = { id: number; width: number; scene: string; height: number }

/** What takes its height from what is in it, by its `data-frame`. */
const PARTS = ["head", "lead", "stats", "chips", "bar", "title", "card", "list"] as const
export type Size = {
  width: number
  scene: string
  view: string
  /** Of the first cards each: one to a row, that of a machine without probes is shorter. */
  cards?: number[]
} & Record<(typeof PARTS)[number], number>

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
  return same && like(size, sizeOf(scene, view, () => 0)) && Array.isArray(size.cards ?? []) ? size : undefined
}

/** How tall the head of the page of node `id` was, where it was of a window and a scene like these. */
export const headFor = ({ node }: Frame, scene: string, id: number | null) =>
  node && node.id === id && node.width === innerWidth && node.scene === scene ? node.height : undefined

const heightOf = (part: string) => document.querySelector(`[data-frame=${part}]`)?.getBoundingClientRect().height ?? 0

/** The cards of the list, those of machines never set up ("new"), much shorter, among them if `all`. */
const cardsOf = (all: boolean) =>
  Array.from(document.querySelectorAll<HTMLElement>(`[data-frame=card]${all ? ",[data-frame=new]" : ""}`), (el) => ({ id: Number(el.dataset.node), ...rectOf(el) }))
const rectOf = (el: Element) => {
  const { top, height } = el.getBoundingClientRect()
  return { top, height }
}
/** How tall a card is, by one that starts on screen: one further off may never have been drawn, and stands at what it was taken for. */
const cardHeight = () => cardsOf(false).find(({ top }) => top >= 0 && top < innerHeight)?.height

/**
 * How tall each card was as the list was last left, by node, and how tall they are
 * otherwise: what one is taken to be until the browser has drawn it. All taken for
 * the same, a list left half-way down came back with other cards on screen. Kept
 * with the list, for when the page is loaded again.
 */
const KEPT = readKept("inkpond:rooms")
let rooms = new Map((Array.isArray(KEPT) ? KEPT : []).filter(Array.isArray) as [number, number][])
let room = 0
export function noteCards() {
  rooms = new Map(cardsOf(true).map(({ id, height }) => [id, height]))
  room = cardHeight() ?? room
}
keepWithList("inkpond:rooms", (open) => {
  // None on a node's page, which the list was noted down for.
  if (cardsOf(true).length) noteCards()
  return [...rooms].filter(([id]) => open(id))
})
/** With three probes and a price, a card is this tall. */
const USUAL = 328
export function cardRoom(id = 0): number {
  if (!room) {
    const { size } = readFrame()
    room = (size?.width === innerWidth && size.card) || USUAL
  }
  return rooms.get(id) ?? room
}

/**
 * The page on show: the list, of the nodes `open` says any visitor may see,
 * `unlisted` with rows in it that only its operator does, or a node's; null for one
 * the frame is not of, and false for one nothing may be kept of, nor of an earlier
 * look at it.
 */
type Page =
  | (Omit<Frame, "size" | "strips" | "node"> & Pick<Size, "scene" | "view"> & { open: (id: number) => boolean; unlisted?: boolean })
  | { node: number; scene: string }
  | null
  | false

export function keepFrame(page: Page) {
  if (page === null) return
  try {
    if (!page) return localStorage.removeItem(KEY)
    const last = readFrame()
    const keep = (frame: Frame) => localStorage.setItem(KEY, JSON.stringify(frame))
    if ("node" in page) return keep({ ...last, node: { id: page.node, width: innerWidth, scene: page.scene, height: heightOf("node") } })
    const { scene, view, open, unlisted, ...counts } = page
    const size = sizeOf(scene, view, heightOf)
    size.card = cardHeight() ?? sizeFor(last, scene, view)?.card ?? 0
    if (unlisted) size.list = 0
    else size.cards = cardsOf(true).slice(0, 12).map(({ height }) => height)
    // Of the first card that has any: how many probes a node has only its history says.
    // None where it has said so of one and of no other.
    const strips = document.querySelector("[data-frame=card] [data-ping-open]")?.childElementCount
      ?? (document.querySelector("[data-ping-none]") ? 0 : last.strips)
    keep({ ...counts, strips, size, node: last.node && open(last.node.id) ? last.node : undefined })
  } catch {
    // Then the next visit starts as the first one did.
  }
}

let shown: Page = null
/** Notes the list down as a node's page takes its place: that is the last of it to be seen if the tab is closed there. */
export function noteList() {
  noteCards()
  keepFrame(shown)
}

/** Keeps `page` as the tab is hidden or the page left. */
export function useFrame(page: Page) {
  useEffect(() => {
    shown = page
  })
  useEffect(() => {
    const keep = () => keepFrame(shown)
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
