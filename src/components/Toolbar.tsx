import { useEffect, useRef } from "react"

import { ChoiceMenu } from "@/components/ChoiceMenu"
import { GridIcon, OrderIcon, RowsIcon, SearchIcon, SortIcon } from "@/components/icons"

import { SORTS, type SortKey } from "@/lib/filter"

// Searching has a key with a modifier. A bare "/" took any stray press, or a
// word spoken to voice control, as a command, with no way to switch it off
// (WCAG 2.1.4).
const MAC = /mac|iphone|ipad/i.test(navigator.platform)

// One look for both controls, at the height of the group tabs beside them.
const FIELD =
  "h-10 rounded-lg border bg-card text-base sm:h-[34px] touch:h-11 outline-none transition-colors hover:border-ring focus-visible:border-focus focus-visible:ring-1 focus-visible:ring-focus md:text-xs"

/** The chosen segment of a segmented control: a step up from its trough, which in the dark is lighter, not darker. */
export const RAISED = "bg-card shadow-xs dark:bg-[color-mix(in_srgb,var(--foreground)_11%,var(--card))]"

/**
 * Search and order, at the end of the row the group tabs are on. Deliberately
 * no more than this: two quiet controls beside the tabs, rather than a bar of
 * their own between the summary and the nodes.
 *
 * Set at 16px on a phone, where iOS zooms the page into any smaller field the
 * moment it is focused.
 */
export type View = "cards" | "table"

export function Toolbar({ query, sort, view, ping = true, onQuery, onSort, onView }: {
  query: string
  sort: SortKey
  view: View
  ping?: boolean
  onQuery: (query: string) => void
  onSort: (sort: SortKey) => void
  onView: (view: View) => void
}) {
  // At the row's end from xl, where there is room to spare. Narrower, it takes
  // what the tabs and chips leave of a row, or a row of its own, the search
  // field growing to fill it, so its end lines up with the cards' below. On a
  // phone, what the heading leaves of its row: there the order is an icon until
  // one is picked, and on the narrowest always.
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "k" || !(MAC ? e.metaKey : e.ctrlKey) || e.shiftKey || e.altKey || e.defaultPrevented) return
      if (document.querySelector('[role="menu"]')) return
      e.preventDefault()
      inputRef.current?.focus()
      inputRef.current?.select()
    }
    addEventListener("keydown", onKey)
    return () => removeEventListener("keydown", onKey)
  }, [])
  const sorts = SORTS.filter(([key]) => ping || key !== "ping").map(([value, label]) => ({ value, label }))
  const current = sorts.find((s) => s.value === sort)?.label ?? sorts[0].label
  return (
    <div className="flex flex-1 items-center gap-2 max-sm:min-w-0 sm:flex-[1_1_18rem] lg:flex-[1_1_14.5rem] xl:ml-auto xl:flex-none">
      <div className="group/search relative min-w-0 flex-1 xl:w-44 xl:flex-none">
        <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <input
          ref={inputRef}
          type="text"
          aria-label="搜索节点"
          aria-keyshortcuts={MAC ? "Meta+K" : "Control+K"}
          inputMode="search"
          enterKeyHint="search"
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={(e) => {
            // An Escape that cancels what an input method is composing is its own.
            if (e.key !== "Escape" || e.nativeEvent.isComposing) return
            e.preventDefault()
            if (query) onQuery("")
            else inputRef.current?.blur()
          }}
          placeholder="搜索"
          className={`${FIELD} w-full pr-7 pl-8 placeholder:text-muted-foreground`}
        />
        {query ? (
          <button
            type="button"
            aria-label="清除搜索"
            data-tip="清除 (Esc)"
            onClick={() => {
              onQuery("")
              inputRef.current?.focus()
            }}
            className="absolute top-1/2 right-1.5 inline-flex size-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-sm text-muted-foreground transition-colors outline-none before:absolute before:-inset-y-2.5 before:-right-2.5 before:-left-0.5 before:content-[''] hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-focus"
          >
            ×
          </button>
        ) : (
          <kbd
            aria-hidden
            className="pointer-events-none absolute top-1/2 right-2 hidden -translate-y-1/2 rounded border bg-muted/60 touch:hidden px-1 font-mono text-[10px] leading-4 text-muted-foreground group-focus-within/search:hidden sm:inline-block"
          >
            {MAC ? "⌘K" : "Ctrl K"}
          </kbd>
        )}
      </div>
      <ChoiceMenu
        label="排序方式"
        title={`排序：${current}`}
        value={sort}
        items={sorts}
        onPick={(next) => onSort(next)}
        buttonClassName={`${FIELD} inline-flex cursor-pointer items-center gap-1.5 pr-2 pl-2.5 whitespace-nowrap aria-expanded:border-ring max-sm:min-w-11 max-sm:justify-center max-sm:px-3`}
      >
        <OrderIcon className="size-4.5 text-muted-foreground sm:hidden" />
        <span className={sort === "default" ? "max-sm:hidden" : "max-[22.4375rem]:hidden"}>{current}</span>
        <SortIcon className="size-3.5 text-muted-foreground max-sm:hidden" />
      </ChoiceMenu>
      {/* Cards or a table. The table needs a laptop's width to be worth it, so a
          phone is not offered it. */}
      <div role="group" aria-label="显示方式" className="hidden h-[34px] items-center gap-0.5 rounded-lg bg-secondary/70 p-0.5 touch:h-11 xl:flex">
        {([["cards", "卡片", GridIcon], ["table", "列表", RowsIcon]] as const).map(([value, label, Icon]) => (
          <button
            key={value}
            data-tip={label}
            aria-label={label}
            aria-pressed={view === value}
            onClick={() => onView(value)}
            className={`tap inline-flex size-[30px] touch:size-10 items-center justify-center rounded-md transition-colors outline-none focus-visible:ring-2 focus-visible:ring-focus ${
              view === value ? `${RAISED} text-foreground` : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Icon className="size-4" />
          </button>
        ))}
      </div>
    </div>
  )
}
