import { memo, type ReactNode } from "react"

import { FOREVER } from "@/lib/format"
import type { Reading } from "@/lib/ledger"
import { cn } from "@/lib/utils"

/**
 * A card's rows, all on the same columns -- what it is, a line, how much, of how
 * much -- so that a card reads down as one account and across as a comparison
 * with its neighbours. Set widths, not the content's: the name's is four
 * characters, as 北京电信 needs, and nothing that arrives later moves a line.
 * The latency rows (CardPing) keep to the same, but for a longer name of their own.
 */
export const LEDGER = "grid gap-y-1.5 text-xs"
const ROW = "grid grid-cols-[3rem_minmax(0,1fr)_2.25rem_3rem] items-center gap-x-2"
const NAME = "truncate text-muted-foreground"

/** A row of words or figures beside its name, over the other three columns. */
export function LedgerLine({ name, className, children }: { name: string; className?: string; children: ReactNode }) {
  return (
    <div className={cn(ROW, className)}>
      <span className={NAME}>{name}</span>
      <div className="col-span-3 min-w-0">{children}</div>
    </div>
  )
}

/**
 * One resource: a thin line in the second ink, since a machine half full is as
 * it should be; the warning's own colour once it is not.
 *
 * Memoised on its plain props: of a card's four, only those whose figures moved
 * since the last push draw again.
 */
export const LedgerMeter = memo(function LedgerMeter({ label, pct, figure, of, hint, tone, open }: Reading) {
  const filled = pct === null ? 0 : Math.min(100, Math.max(0, pct))
  const ink = tone === "hot" ? "text-hot" : tone === "warn" ? "text-warn" : ""
  return (
    <div className={ROW} data-tip={hint}>
      <span className={NAME}>{label}</span>
      {open ? (
        <span className="text-muted-foreground">{FOREVER}</span>
      ) : (
        // Moved rather than resized: a transform eases on the compositor, where
        // a width would lay the page out again on every frame of every bar's
        // ease, each push. A full-length bar slid left out of the track, rather
        // than one scaled down, so its leading end keeps its round cap; the
        // track's own rounding clips the other end.
        <span className="keep-colors h-1 overflow-hidden rounded-full bg-muted">
          <span
            className={cn("block size-full rounded-full transition-transform duration-500 motion-reduce:transition-none", tone === "hot" ? "bg-hot" : tone === "warn" ? "bg-warn" : "bg-ink")}
            style={{ transform: `translateX(${filled - 100}%)` }}
          />
        </span>
      )}
      <span className={cn("tnum text-right font-medium whitespace-nowrap", ink, open && "col-span-2")}>{figure}</span>
      {/* The hint says of how much as well, and how much of it: read out in its place. */}
      {!open && <span className="tnum text-right whitespace-nowrap text-muted-foreground" aria-hidden>{of}</span>}
      <span className="sr-only">，{hint}</span>
    </div>
  )
})
