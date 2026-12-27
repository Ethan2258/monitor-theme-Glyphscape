import { useMemo, useState } from "react"

import { Flag } from "@/components/Flag"
import { late } from "@/components/Late"
import type { Node } from "@/lib/api"
import { chunk } from "@/lib/chunk"
import { countryName } from "@/lib/countries"
import { useMedia } from "@/lib/media"
import { cn, focusList } from "@/lib/utils"

/**
 * The globe, and the land it draws, in a file of their own: 25 kB the first
 * paint does not wait on. Fetched as soon as this module runs, alongside the
 * page's own first render, so it is usually there before the summary is; until
 * then its outline holds its place. If it cannot be had, the chips below do its
 * work alone.
 */
const globeFile = chunk(() => import("@/components/Globe").then((m) => m.Globe))
globeFile.load().catch(() => {})
const globePlace = (
  <div className="mx-auto aspect-square w-full max-w-[17rem] p-3.5 lg:max-w-[19rem]" aria-hidden>
    <div className="wait size-full rounded-full border border-foreground/10" />
  </div>
)
const Globe = late(globeFile, globePlace, () => null)

/** How many countries are listed before the rest fold behind a count. */
const SHOWN = 8

/** Below Tailwind's `sm`, where the chips sit in one scrolling row. */
const NARROW = matchMedia("(max-width: 39.9375rem)")

const COLUMN = "flex min-w-0 flex-col items-center gap-4 lg:w-[28.5rem]"
const CHIPS = "flex flex-wrap gap-1.5 touch:gap-y-2"
const UNDER_GLOBE = "justify-center"
// Below sm, one row that scrolls sideways (bleeding to the screen's edges, so a
// chip cut off there says there are more), rather than three or four wrapped
// rows pushing the first card further down. Clear of the head of the page, which
// lies over what is below it and took a chip's upper touches and dimmed its ring.
const OVER_LIST =
  "mb-3 pt-1 max-sm:-mx-4 max-sm:mb-1 max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:px-4 max-sm:pb-1 max-sm:[scrollbar-width:none] max-sm:[&::-webkit-scrollbar]:hidden"

/** Their place until the nodes are in, with `count` chips in it. */
export function RegionsFrame({ count, height, globe }: { count: number; height?: number; globe: boolean }) {
  return (
    <div data-pond-avoid="" className={globe ? COLUMN : "contents"} aria-hidden>
      {globe && globePlace}
      <div className={cn(CHIPS, globe ? UNDER_GLOBE : OVER_LIST, "content-start")} style={{ minHeight: height }}>
        {Array.from({ length: Math.min(count, SHOWN + 1) }, (_, i) => <span key={i} className="wait blank h-9 w-19 shrink-0 rounded-full! sm:h-7 touch:h-9" />)}
      </div>
    </div>
  )
}

/**
 * Where the nodes are: the globe, and under it one chip a country, the most
 * nodes first. Either narrows the list to a country, and the same press again
 * lets go of it. The fish swim round it (`data-pond-avoid`). Where the page is
 * one column the two part: the chips stand over the list, the globe goes below.
 */
export function Regions({ nodes, selected, onPick, globe = true, chips = true }: {
  nodes: Node[]
  selected: string | null
  onPick: (code: string | null) => void
  globe?: boolean
  chips?: boolean
}) {
  const [all, setAll] = useState(false)
  const phone = useMedia(NARROW)

  const regions = useMemo(() => {
    const by = new Map<string, { code: string; count: number; online: number }>()
    for (const n of nodes) {
      if (!n.country) continue
      const code = n.country.toUpperCase()
      const region = by.get(code) ?? { code, count: 0, online: 0 }
      region.count++
      if (n.online) region.online++
      by.set(code, region)
    }
    // The order met breaks a tie, so chips do not swap places as nodes come and go.
    return [...by.values()].sort((a, b) => b.count - a.count)
  }, [nodes])

  // One more than the limit is listed whole: a chip saying "+1" would take the
  // room of the country it stands for.
  // A phone lists every country in one row that scrolls sideways, so nothing
  // needs folding there; the fold is for the wrapped rows of a wider screen.
  const fold = !all && regions.length > SHOWN + 1
  const listed = fold ? regions.filter((r, i) => i < SHOWN || r.code === selected) : regions
  const chip =
    "tap inline-flex h-9 items-center gap-1.5 rounded-full border sm:h-7 touch:h-9 bg-card px-2.5 text-xs shadow-xs transition-colors outline-none hover:border-ring focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-focus"

  return (
    <div data-pond-avoid="" data-sky-ignore="" className={globe ? COLUMN : "contents"}>
      {globe && <Globe countries={regions} selected={selected} onPick={onPick} />}
      {chips && regions.length > 0 && (
        <div role="group" aria-label="地区" data-frame="chips" className={cn(CHIPS, globe ? UNDER_GLOBE : OVER_LIST)}>
          {(phone ? regions : listed).map((r, i) => {
            const on = r.code === selected
            const name = countryName(r.code)
            return (
              <button
                key={r.code}
                aria-pressed={on}
                data-tip={`${name} · ${r.count} 台${r.online < r.count ? `，${r.online} 在线` : ""}`}
                onClick={() => {
                  // Listed past the fold only while picked, it goes with the pick.
                  if (on && !phone && fold && i >= SHOWN) focusList()
                  onPick(on ? null : r.code)
                }}
                className={cn(chip, "shrink-0", on && "border-foreground/60 bg-secondary")}
              >
                <Flag code={r.code} named className="h-2.5 w-3.5 rounded-[2px]" />
                {name}
                <span className="tnum text-muted-foreground">{r.count}</span>
              </button>
            )
          })}
          {!phone && regions.length > SHOWN + 1 && (
            <button
              onClick={() => setAll(!all)}
              aria-expanded={all}
              className={cn(chip, "text-muted-foreground")}
            >
              {/* Named by what it shows, "+3" first, so that saying it to voice control finds it. */}
              {all ? "收起" : `+${regions.length - listed.length}`}
              <span className="sr-only">{all ? "地区" : " 个地区"}</span>
            </button>
          )}
        </div>
      )}
    </div>
  )
}
