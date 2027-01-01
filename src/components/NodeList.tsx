import { startTransition, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react"

import type { OpenNode } from "@/components/CardPing"
import { EmptyState } from "@/components/EmptyState"
import { Flag } from "@/components/Flag"
import { SearchIcon, ServerIcon } from "@/components/icons"
import { CardFrame, NodeCard } from "@/components/NodeCard"
import { NodeTable } from "@/components/NodeTable"
import { RAISED, Toolbar, type View } from "@/components/Toolbar"
import { Card } from "@/components/ui/card"
import type { Node } from "@/lib/api"
import { countryName } from "@/lib/countries"
import type { Rates } from "@/lib/cost"
import { countRoom, countText, NO_FILTERS, STATUSES, type FilterChoice, type Filters, type Status } from "@/lib/filter"
import { cardRoom, type Waiting } from "@/lib/frame"
import { useMedia } from "@/lib/media"
import { cn, focusList } from "@/lib/utils"

// The table is 68 rem wide; below 80 rem it was cut off at its right edge, so
// there the table view falls back to cards. Tailwind's `xl`, at which the
// toolbar offers the table.
const WIDE = matchMedia("(min-width: 80rem)")

// As many across as fit, whatever is left over: a column fewer, to spare the last row a card on its
// own, made every card a third wider and the list no shorter.
const GRID = "grid items-stretch gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
const WIDER = [40, 64, 80].map((rem) => matchMedia(`(min-width: ${rem}rem)`))
const across = () => WIDER.filter((wide) => wide.matches).length + 1
/** What a row of them takes, with the gap after it. */
const rowRoom = () => cardRoom() + 16

/**
 * How many of `total` cards to draw in `grid`, and the room to keep for the
 * others. As the page opens, the rows in view first and the rest a frame later:
 * each card is ninety elements to style and lay out, and the first look at the
 * page waited for every one of them.
 */
function useRows(grid: RefObject<HTMLElement | null>, opening: boolean, total: number): [drawn: number, room: number] {
  const [drawn, setDrawn] = useState(() => (opening ? across() : Infinity))
  useLayoutEffect(() => {
    if (drawn >= total) return
    // Before anything is painted, all the rows that would be seen, at once: one by
    // one, React gave up after fifty. And all of them where the page opens with the
    // table, which they later take the place of.
    const bottom = grid.current?.lastElementChild?.getBoundingClientRect().bottom ?? -Infinity
    const rows = Math.ceil((innerHeight - bottom) / rowRoom())
    // oxlint-disable-next-line react/set-state-in-effect
    if (rows > 0) return setDrawn(drawn + across() * rows)
    const frame = requestAnimationFrame(() => startTransition(() => setDrawn(Infinity)))
    return () => cancelAnimationFrame(frame)
  }, [grid, drawn, total])
  return [drawn, drawn < total ? Math.ceil((total - drawn) / across()) * rowRoom() : 0]
}

/**
 * Scrolls a row that runs off its side to what is pressed in it: as it is first there and
 * whenever its width changes, as on a phone turned, at once; and to what one of `picks`
 * presses, which may come from elsewhere. To all of it where that fits.
 */
function usePressedInSight(row: RefObject<HTMLElement | null>, phone: boolean, ...picks: (string | null)[]) {
  const seen = useRef<Element[]>(null)
  useLayoutEffect(() => {
    const strip = row.current
    if (!strip) return
    // Tells of its size as it begins to, before the page is painted.
    const sized = new ResizeObserver(() => intoSight(strip, pressedIn(strip), "instant"))
    sized.observe(strip)
    return () => sized.disconnect()
  }, [row, phone])
  useEffect(() => {
    const strip = row.current
    const pressed = pressedIn(strip)
    const picked = seen.current && pressed.find((el) => !seen.current!.includes(el))
    seen.current = pressed
    if (!strip || !picked) return
    intoSight(strip, [...pressed.filter((el) => el !== picked), picked], matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth")
    // oxlint-disable-next-line react/exhaustive-deps
  }, [row, ...picks])
}
const pressedIn = (strip: HTMLElement | null) => [...(strip?.querySelectorAll<HTMLElement>('[aria-pressed="true"]') ?? [])]
/** Scrolls `strip` no further than it takes to show `els`, or where they are too far apart, the last of them. */
function intoSight(strip: HTMLElement, els: HTMLElement[], behavior: ScrollBehavior) {
  // Clear of the edge by the row's own margin there.
  const pad = Math.max(8, parseFloat(getComputedStyle(strip).paddingLeft))
  const from = strip.getBoundingClientRect().left - strip.scrollLeft
  const room = strip.clientWidth - 2 * pad
  for (const some of [els, els.slice(-1)]) {
    const left = Math.min(...some.map((el) => el.getBoundingClientRect().left)) - from
    const right = Math.max(...some.map((el) => el.getBoundingClientRect().right)) - from
    if (!some.length || (some.length > 1 && right - left > room)) continue
    if (left < strip.scrollLeft + pad) strip.scrollTo({ left: Math.max(0, left - pad), behavior })
    else if (right > strip.scrollLeft + strip.clientWidth - pad) strip.scrollTo({ left: right - strip.clientWidth + pad, behavior })
    return
  }
}

/**
 * The nodes, on the paper below the pond: a heading row -- the count, the group
 * tabs once the operator has grouped anything, search and order at its end --
 * and the cards under it. On a `phone` the search is beside the heading, and the
 * states share a row with `regions`, the countries' chips: each had its own, and
 * with groups the first card was off the screen.
 */
export function NodeList({ phone, regions, waiting, opening, nodes, authed, groups, ungrouped, group, shown, counts, filters, onFilters, onOpen, onPrefetch, toolbar, price, ping, rates, primary, view, onView }: {
  phone: boolean
  regions: ReactNode
  waiting: Waiting | null
  /** Whether the page is only now being opened, and at the list. */
  opening: boolean
  /** How many nodes are in each state, of those the group and country leave. */
  counts: Record<Status, number>
  /** Every node, in the operator's order. */
  nodes: Node[]
  /** Whether the reader is signed in, and so runs the site. */
  authed: boolean
  groups: string[]
  ungrouped: number
  /** The group tab in force: null for all of them, "" for the ungrouped. */
  group: string | null
  /** What the filters leave, in the order picked. */
  shown: Node[]
  filters: Filters
  onFilters: (choice: FilterChoice) => void
  onOpen: OpenNode
  onPrefetch?: () => void
  toolbar: boolean
  price: boolean
  ping: boolean
  rates: Rates
  primary: "CNY" | "USD"
  view: View
  onView: (view: View) => void
}) {
  const narrowed = filters.group !== null || filters.region !== null || filters.query.trim() !== "" || filters.status !== null
  // A state no node is in has nothing to show, and is left out -- unless it is
  // the one picked, which stays so it can be let go of.
  const states = STATUSES.filter(([key]) => counts[key] > 0 || filters.status === key)
  const tabs = [
    [null, "全部", nodes.length] as const,
    ...groups.map((g) => [g, g, nodes.filter((n) => n.group === g).length] as const),
    ...(ungrouped && groups.length ? [["", "未分组", ungrouped] as const] : []),
  ]
  // A hub that has never filled in a price would otherwise show 免费 on every card.
  const priced = price && nodes.some((n) => n.price > 0)
  const wide = useMedia(WIDE)
  const tools = toolbar && (waiting ? waiting.frame.cards : nodes.length) > 1
  // Without the toolbar there is no button back to the cards.
  const table = tools && view === "table" && wide
  const said = useSettled(waiting ? null : shown.length === nodes.length ? `共 ${nodes.length} 台` : `显示 ${shown.length} / ${nodes.length} 台`)
  const grid = useRef<HTMLDivElement>(null)
  const [drawn, room] = useRows(grid, opening, shown.length)
  const groupStrip = useRef<HTMLDivElement>(null)
  const chipStrip = useRef<HTMLDivElement>(null)
  usePressedInSight(groupStrip, phone, group)
  usePressedInSight(chipStrip, phone, filters.status, filters.region)

  // As tall as its line, and that as a chip is before there are any: with
  // the first machine in trouble the list moved down by the difference.
  const title = (
    <h2
      id="list"
      tabIndex={-1}
      data-frame={waiting ? undefined : "title"}
      style={{ minHeight: waiting?.size?.title }}
      className="flex min-h-7 scroll-mt-4 items-center self-stretch max-sm:scroll-mt-1.5 text-base font-medium outline-none touch:min-h-9"
    >
      <span className="max-sm:whitespace-nowrap">
        节点
        <span
          className="tnum ml-2 inline-block text-sm font-normal text-muted-foreground"
          style={{ minWidth: phone && tools ? countRoom(waiting ? waiting.frame.cards : nodes.length) : undefined }}
        >
          {waiting ? "" : countText(shown.length, nodes.length)}
        </span>
      </span>
    </h2>
  )
  const search = tools && (
    <Toolbar
      query={filters.query}
      sort={filters.sort}
      ping={ping}
      onQuery={(query) => onFilters({ query })}
      onSort={(sort) => onFilters({ sort })}
      view={view}
      onView={onView}
    />
  )
  // Group tabs appear only once the operator has grouped something, so
  // a hub without groups keeps the page it always had. There may be
  // dozens: the strip scrolls within itself.
  const groupTabs = groups.length > 0 && (
    <div
      ref={groupStrip}
      role="group"
      aria-label="分组"
      className="flex max-w-full min-w-0 gap-0.5 overflow-x-auto rounded-lg bg-secondary/70 p-0.5 touch:p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {tabs.map(([value, label, count]) => (
        <button
          // Group names are free text, so they carry a prefix no key of
          // the 全部 tab can share.
          key={value === null ? "*" : `=${value}`}
          aria-pressed={group === value}
          onClick={() => onFilters({ group: value, region: null })}
          className={cn(
            "tap inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset touch:h-9",
            group === value ? `${RAISED} font-medium` : "text-muted-foreground hover:text-foreground",
          )}
        >
          {label}
          <span className="tnum text-xs text-muted-foreground">{count}</span>
        </button>
      ))}
    </div>
  )
  // The chips grow to a fingertip's height on a phone; 28px is enough
  // for a pointer, not for a thumb. There they are filled, as the countries'
  // beside them are.
  const stateChips = states.length > 0 && (
    <div role="group" aria-label="状态" className={cn("flex items-center gap-1.5", phone ? "shrink-0" : "flex-wrap touch:gap-y-2")}>
      {states.map(([key, label]) => {
        const on = filters.status === key
        return (
          <button
            key={key}
            aria-pressed={on}
            onClick={() => {
              // At none left, letting go of it removes it.
              if (on && !counts[key]) focusList()
              onFilters({ status: on ? null : key })
            }}
            className={cn(
              "tap inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-focus touch:h-9 max-sm:h-9 max-sm:shadow-xs",
              on
                ? "border-foreground/50 bg-secondary text-foreground"
                : "text-muted-foreground hover:border-ring hover:text-foreground max-sm:bg-card",
            )}
          >
            <span className={cn("keep-colors size-1.5 rounded-full", key === "offline" || key === "traffic" ? "bg-hot" : key === "expiring" ? "bg-warn" : "bg-muted-foreground")} />
            {label}
            <span className="tnum">{counts[key]}</span>
          </button>
        )
      })}
    </div>
  )

  return (
    <>
      <div
        data-frame={waiting ? undefined : "bar"}
        style={{ minHeight: waiting?.size?.bar }}
        // What stands before the search box is not known yet, nor so, where the
        // row wraps, on which line it will be. On a phone it is on the first, and
        // the chips on the last; that row is clear of the head of the page, which
        // lies over what is below it, by more than `scroll-mt` on the heading: with
        // the list gone to, none of the head is then in sight, which the browser held
        // on to where a pick from the globe below made it less tall.
        className={cn("flex flex-wrap items-center gap-x-4 gap-y-3 max-sm:pt-2", waiting && "content-start max-sm:content-between sm:max-xl:[&>:not(h2)]:invisible")}
      >
        {phone ? <div className="flex w-full items-center gap-2">{title}{search}</div> : title}
        {/* What a filter or a search leaves, read out once typing has paused. */}
        <p role="status" className="sr-only">{said}</p>
        {groupTabs}
        {/* Active country filter chip, so a reader scrolled past the globe can
            see and clear the region filter in place. Where the countries' own
            chips are in this row, the one pressed there says so already. */}
        {filters.region !== null && !regions && (
          <button
            type="button"
            onClick={() => {
              focusList()
              onFilters({ region: null })
            }}
            aria-label={`清除地区筛选：${countryName(filters.region)}`}
            data-tip="清除地区筛选"
            className="tap inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border border-foreground/50 bg-secondary px-2.5 text-xs text-foreground transition-colors outline-none hover:border-foreground/70 focus-visible:ring-2 focus-visible:ring-focus touch:h-9 max-sm:px-3"
          >
            <Flag code={filters.region} named className="h-2.5 w-3.5 rounded-[2px]" />
            {countryName(filters.region)}
            <span className="ml-0.5 text-muted-foreground" aria-hidden>×</span>
          </button>
        )}
        {/* On a phone one row that scrolls sideways, what needs looking at first: it
            bleeds to the screen's edges, so a chip cut off there says there are more. */}
        {phone ? (
          (stateChips || regions) && (
            <div ref={chipStrip} className="-mx-4 -my-1 flex w-[calc(100%+2rem)] items-center gap-1.5 overflow-x-auto px-4 py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {stateChips}
              {stateChips && regions && <span className="mx-1 h-4 w-px shrink-0 bg-border" aria-hidden />}
              {regions}
            </div>
          )
        ) : stateChips}
        {!phone && search}
      </div>

      {waiting ? (
        table ? (
          <Card className="bg-card" style={{ height: waiting.size?.list || "30rem" }} aria-hidden />
        ) : (
          <div className={GRID} aria-hidden>
            {/* No more of them than fill the window. */}
            {Array.from({ length: Math.min(waiting.frame.cards, across() * Math.ceil(innerHeight / 400)) }, (_, i) => (
              <CardFrame key={i} height={waiting.size?.cards?.[i] || waiting.size?.card} usual={Math.max(0, ...(waiting.size?.cards ?? []))} strips={ping ? waiting.frame.strips : 0} price={price && waiting.frame.priced} />
            ))}
          </div>
        )
      ) : nodes.length === 0 ? (
        <div className="py-10">
          <EmptyState icon={ServerIcon} title="还没有节点">
            {authed ? "在 hub 后台添加节点并装好 agent，节点上报后会出现在这里。" : "站点还没有公开任何节点。"}
          </EmptyState>
        </div>
      ) : shown.length === 0 ? (
        <div className="py-10">
          <EmptyState
            icon={SearchIcon}
            title={filters.query.trim() ? `没有名称或备注含「${filters.query.trim()}」的节点` : "没有符合条件的节点"}
            action={narrowed ? { label: "清除筛选", onClick: () => { focusList(); onFilters({ ...NO_FILTERS, sort: filters.sort }) } } : undefined}
          >
            {narrowed ? `换个关键词或筛选条件，或清除筛选看全部 ${nodes.length} 台。` : undefined}
          </EmptyState>
        </div>
      ) : table ? (
        // onOpen goes to every row as it is, never wrapped per row: App keeps it
        // stable, so a row whose node did not change is skipped on a push.
        <div data-frame="list" onPointerEnter={onPrefetch} onFocus={onPrefetch}>
          <NodeTable
            nodes={shown}
            price={priced}
            ping={ping}
            rates={rates}
            primary={primary}
            onOpen={onOpen}
            sort={filters.sort}
            onSort={(sort) => onFilters({ sort })}
          />
        </div>
      ) : (
        <div ref={grid} className={GRID} style={{ paddingBottom: room }} onPointerEnter={onPrefetch} onFocus={onPrefetch}>
          {shown.slice(0, drawn).map((n) => (
            <NodeCard key={n.id} node={n} authed={authed} price={priced} rates={rates} primary={primary} onOpen={onOpen} />
          ))}
        </div>
      )}
    </>
  )
}

/**
 * `text` once it has held for half a second, and nothing until it first
 * changes: for a live region, which then speaks once after a burst of typing
 * rather than at every letter, and says nothing as the page loads. Null while
 * there is nothing to say yet.
 */
function useSettled(text: string | null): string {
  const first = useRef(text)
  const [settled, setSettled] = useState("")
  useEffect(() => {
    first.current ??= text
    if (text === null || (text === first.current && !settled)) return
    const timer = setTimeout(() => setSettled(text), 500)
    return () => clearTimeout(timer)
  }, [text, settled])
  return settled
}
