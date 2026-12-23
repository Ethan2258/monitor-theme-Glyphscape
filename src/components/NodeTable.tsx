import { memo } from "react"

import { PingCell, type OpenNode } from "@/components/CardPing"
import { About, Country, daysLeft, deployed, NodeLink } from "@/components/NodeCard"
import { Card } from "@/components/ui/card"
import type { Node } from "@/lib/api"
import { convert, remaining, type Rates } from "@/lib/cost"
import { cancelIntentPrefetch, onIntentDown, onIntentEnter } from "@/lib/detail-cache"
import { TRAFFIC_WARN, type SortKey } from "@/lib/filter"
import { bytes, cycle, expiryTone, FOREVER, money, pct as formatPct, percent, rate, sinceSeen, trafficBytes, uptime } from "@/lib/format"
import { monthUsage } from "@/lib/traffic"
import { cn } from "@/lib/utils"

// One grid for the heading and every row, so the columns line up. Each
// column at its narrowest still holds its longest usual figure (the load
// average, three round trips of four digits, "剩余 ¥788.82 · 1000 天到期"), and all of them
// together, with the gaps and padding, come to 75rem: the 1215px a 1280 window
// leaves the table, so it is whole wherever it is offered, with no sideways
// scroll cutting off the price column.
const COLUMNS_PING = "grid grid-cols-[minmax(10rem,2.2fr)_minmax(5.5rem,1fr)_minmax(6rem,1fr)_repeat(2,minmax(5.5rem,1fr))_minmax(6.5rem,1.15fr)_minmax(8rem,1.15fr)_minmax(7.5rem,1.15fr)_minmax(10rem,1.5fr)] items-center gap-x-4"
const COLUMNS_NO_PING = "grid grid-cols-[minmax(12rem,2.4fr)_minmax(5.5rem,1fr)_minmax(6rem,1fr)_repeat(2,minmax(5.5rem,1fr))_minmax(6.5rem,1.15fr)_minmax(7.5rem,1.15fr)_minmax(10rem,1.5fr)] items-center gap-x-4"

/** A percentage over a thin bar: red past 90 %, amber past `warn`, eased on the compositor like Meter.tsx. */
const Bar = memo(function Bar({ pct, foot, warn }: { pct: number | null; foot?: string; warn?: number }) {
  if (pct === null) return <span className="tnum text-xs text-muted-foreground">—</span>
  const filled = Math.min(100, Math.max(0, pct))
  const hot = pct >= 90
  const warned = !hot && warn !== undefined && pct >= warn
  return (
    <div className="min-w-0">
      <div className={cn("tnum text-[13px] font-medium", hot && "text-hot", warned && "text-warn")}>
        {formatPct(pct < 10 ? pct.toFixed(1) : pct.toFixed(0))}
      </div>
      <div className="keep-colors mt-1 h-1 w-full overflow-hidden rounded-full bg-muted">
        <div
          className={cn(
            "h-full w-full rounded-full transition-transform duration-500 motion-reduce:transition-none",
            hot ? "bg-hot" : warned ? "bg-warn" : "bg-foreground/80",
          )}
          style={{ transform: `translateX(${filled - 100}%)` }}
        />
      </div>
      {foot && <div className="tnum mt-1 truncate text-[11px] text-muted-foreground">{foot}</div>}
    </div>
  )
})

function SortHeader({
  label,
  unit,
  sortKey,
  activeSort,
  asc = false,
  onSort,
}: {
  label: string
  /** The unit of the column's bare figures. */
  unit?: string
  sortKey: SortKey
  activeSort?: SortKey
  asc?: boolean
  onSort?: (next: SortKey) => void
}) {
  const active = activeSort === sortKey
  const title = unit ? `${label} ${unit}` : label
  if (!onSort) return <span role="columnheader">{title}</span>
  return (
    <span role="columnheader" aria-sort={active ? (asc ? "ascending" : "descending") : "none"} className="min-w-0">
      <button
        type="button"
        onClick={() => onSort(active ? "default" : sortKey)}
        data-tip={active ? "点击恢复默认排序" : `按${label}排序`}
        className={cn(
          "-mx-1.5 -my-1 inline-flex max-w-full cursor-pointer items-center gap-1 rounded-md px-1.5 py-1 text-left transition-colors outline-none hover:bg-secondary/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-focus",
          active && "font-medium text-foreground",
        )}
      >
        <span className="truncate">{title}</span>
        {active && (
          <span aria-hidden className="tnum shrink-0 text-[10px] leading-none text-muted-foreground">
            {asc ? "↑" : "↓"}
          </span>
        )}
      </button>
    </span>
  )
}

/**
 * The nodes as a table, one row each: for a long list, where cards make the
 * eye travel. Every column is a figure the cards carry, in the same order --
 * who and where, state, CPU, memory, disk, live speed, this period's traffic,
 * and what it costs -- so the two views read alike. Below a laptop's width the
 * list falls back to cards (`useWide` in NodeList.tsx).
 */
export function NodeTable({ nodes, price, ping = true, rates, primary, onOpen, sort, onSort }: {
  nodes: Node[]
  price: boolean
  ping?: boolean
  rates: Rates
  primary: "CNY" | "USD"
  onOpen: OpenNode
  sort?: SortKey
  onSort?: (sort: SortKey) => void
}) {
  const columns = ping ? COLUMNS_PING : COLUMNS_NO_PING
  return (
    <Card className="flex-col overflow-x-auto bg-card">
      {/* A table to a screen reader as well, so each figure is read with its
          column's name; drawn as a grid, which a <table> would not allow. */}
      <div role="table" aria-label="节点列表" className={ping ? "min-w-[75rem]" : "min-w-[66rem]"}>
        <div role="row" className={cn(columns, "border-b px-5 py-2.5 text-xs text-muted-foreground")}>
          <SortHeader label="节点" sortKey="name" activeSort={sort} asc onSort={onSort} />
          <span role="columnheader">状态</span>
          <SortHeader label="CPU" sortKey="cpu" activeSort={sort} onSort={onSort} />
          <SortHeader label="内存" sortKey="mem" activeSort={sort} onSort={onSort} />
          <SortHeader label="硬盘" sortKey="disk" activeSort={sort} onSort={onSort} />
          <SortHeader label="网速" sortKey="speed" activeSort={sort} onSort={onSort} />
          {ping && <SortHeader label="延迟" unit="ms" sortKey="ping" activeSort={sort} asc onSort={onSort} />}
          <SortHeader label="本期流量" sortKey="traffic" activeSort={sort} onSort={onSort} />
          {price
            ? <SortHeader label="价格 · 剩余" sortKey="price" activeSort={sort} onSort={onSort} />
            : <SortHeader label="到期" sortKey="expiry" activeSort={sort} asc onSort={onSort} />}
        </div>
        {nodes.map((n) => (
          <Row key={n.id} n={n} price={price} ping={ping} rates={rates} primary={primary} onOpen={onOpen} />
        ))}
      </div>
    </Card>
  )
}

/**
 * One node's row. Memoised like the cards: handed the node object a push left
 * unchanged, and the one onOpen for every row, it is skipped outright.
 */
const Row = memo(function Row({ n, price, ping, rates, primary, onOpen }: {
  n: Node
  price: boolean
  ping: boolean
  rates: Rates
  primary: "CNY" | "USD"
  onOpen: OpenNode
}) {
  const pick = (both: { cny: number; usd: number }) => (primary === "CNY" ? money(both.cny, "CNY") : money(both.usd, "USD"))
  const m = n.metrics
  const used = monthUsage(n)
  const usedLabel = trafficBytes(used, n.traffic_base)
  const days = daysLeft(n)
  const left = remaining(n, days)
  const worth = left === null ? null : convert(left, n.currency, rates)
  const code = n.currency.toUpperCase()
  const billed = n.price > 0 && code !== "CNY" && code !== "USD" ? convert(n.price, code, rates) : null
  const columns = ping ? COLUMNS_PING : COLUMNS_NO_PING
  return (
    <div
      role="row"
      // Where the page returns focus on coming back from this node's page.
      data-node={n.id}
      // A click anywhere opens the node; the keyboard's way in is the link on
      // its name, as on the cards (NodeLink).
      onPointerEnter={(e) => {
        if (!(e.target as Element).closest?.("[data-ping-open]")) onIntentEnter(e.pointerType, n.id, "resources")
      }}
      onPointerLeave={() => cancelIntentPrefetch(n.id, "resources")}
      onPointerDown={(e) => {
        if (!(e.target as Element).closest?.("[data-ping-open]")) onIntentDown(e.pointerType, e.button, n.id, "resources")
      }}
      onClick={() => onOpen(n.id)}
      // Rows out of view are skipped by the browser on each push, held at
      // their last measured height (about a row's, 70px, until measured), as
      // the cards are. Focus is an inset ring as well as the tint, which alone
      // was too faint to follow from row to row.
      className={cn(
        columns,
        "cursor-pointer border-b px-5 py-3 transition-colors last:border-b-0 hover:bg-secondary/50 has-[a:focus-visible]:bg-secondary/50 has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-focus has-[a:focus-visible]:ring-inset",
        "[content-visibility:auto] [contain-intrinsic-block-size:auto_70px]",
        !n.online && "text-muted-foreground",
      )}
    >
      <div role="cell" className="min-w-0">
        <div className="flex min-w-0 items-center gap-2">
          <Country node={n} />
          <span className="truncate text-sm font-medium" data-tip={n.name} data-tip-overflow="">
            <NodeLink id={n.id}>{n.name}</NodeLink>
          </span>
        </div>
        <div className="mt-0.5 text-[11px] text-muted-foreground">
          <About
            remark={n.public_remark}
            kind={[n.virt !== "none" && n.virt, n.arch, n.cpu_cores ? `${n.cpu_cores} 核` : ""].filter(Boolean).join(" · ") || "等待首次上报"}
          />
        </div>
      </div>
      <div role="cell" className="tnum min-w-0 text-xs">
        <div className="flex items-center gap-1.5">
          <span className={cn("keep-colors size-1.5 shrink-0 rounded-full", n.online ? "bg-online" : deployed(n) ? "bg-offline" : "bg-muted-foreground/40")} />
          {n.online ? "在线" : deployed(n) ? "离线" : "未接入"}
        </div>
        <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
          {n.online ? (m ? uptime(m.uptime) : "") : deployed(n) && sinceSeen(n) >= 60 ? uptime(sinceSeen(n)) : ""}
        </div>
      </div>
      <div role="cell" className="min-w-0">
        <Bar pct={m ? m.cpu : null} foot={m ? m.load.map((x) => x.toFixed(2)).join(" ") : undefined} />
      </div>
      <div role="cell" className="min-w-0">
        <Bar pct={m ? percent(m.mem_used, m.mem_total) : null} foot={m ? bytes(m.mem_total) : undefined} />
      </div>
      <div role="cell" className="min-w-0">
        <Bar pct={m ? percent(m.disk_used, m.disk_total) : null} foot={m ? bytes(m.disk_total) : undefined} />
      </div>
      {/* The arrows a fifth of the way to the text colour: as the page's own
          rx/tx they were 3.6:1 on the light palette, under text's 4.5:1. */}
      <div role="cell" className="tnum min-w-0 text-xs">
        <div className="truncate"><span className="text-[color-mix(in_srgb,var(--rx)_80%,var(--foreground))]">↓</span> {m ? rate(m.net_rx) : "—"}</div>
        <div className="mt-0.5 truncate"><span className="text-[color-mix(in_srgb,var(--tx)_80%,var(--foreground))]">↑</span> {m ? rate(m.net_tx) : "—"}</div>
      </div>
      {ping && (
        <div role="cell" className="min-w-0">
          <PingCell id={n.id} onOpen={onOpen} />
        </div>
      )}
      <div role="cell" className="min-w-0">
        {n.traffic_limit > 0 ? (
          <Bar pct={percent(used, n.traffic_limit)} warn={TRAFFIC_WARN} foot={`${usedLabel} / ${trafficBytes(n.traffic_limit, n.traffic_base)}`} />
        ) : (
          <div className="tnum text-xs">
            {usedLabel} <span className="text-muted-foreground">· {FOREVER}</span>
          </div>
        )}
      </div>
      <div role="cell" className="tnum min-w-0 text-xs">
        {price && (
          <div className="truncate" data-tip={billed ? `账单 ${money(n.price, code)}` : undefined}>
            {n.price > 0 ? (
              <>
                {billed ? `≈${pick(billed)}` : money(n.price, code)}
                <span className="text-muted-foreground"> / {cycle(n.billing_cycle)}</span>
              </>
            ) : (
              <span className="text-muted-foreground">免费</span>
            )}
          </div>
        )}
        <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
          {/* In the plan's own currency where it has no rate, as the card shows it. */}
          {price && left !== null ? `剩余 ${worth ? pick(worth) : money(left, code)} · ` : ""}
          <span className={expiryTone(days)}>
            {days === null ? "长期" : days < 0 ? `已过期 ${-days} 天` : days === 0 ? "今天到期" : `${days} 天后到期`}
          </span>
        </div>
      </div>
    </div>
  )
})
