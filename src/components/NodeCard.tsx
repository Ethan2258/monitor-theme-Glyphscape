import { memo, type ReactNode } from "react"
import { BackIcon } from "@/components/icons"

import { Badge } from "@/components/ui/badge"
import { Card } from "@/components/ui/card"
import { Flag, hasFlag } from "@/components/Flag"
import { CardPing, PingFrame, type OpenNode } from "@/components/CardPing"
import { late } from "@/components/Late"
import { LEDGER, LedgerLine, LedgerMeter } from "@/components/Ledger"
import { Meter } from "@/components/Meter"
import { hasStatus, TRAFFIC_WARN } from "@/lib/filter"
import type { Node } from "@/lib/api"
import { chunk } from "@/lib/chunk"
import { convert, remaining, type Rates } from "@/lib/cost"
import { cancelIntentPrefetch, onIntentDown, onIntentEnter } from "@/lib/detail-cache"
import { cardRoom } from "@/lib/frame"
import { briefly, bytes, cycle, daysUntil, expiryText, expiryTone, FOREVER, loads, money, pair, percent, price as priced, rate, sinceSeen, trafficBytes, uptime } from "@/lib/format"
import { readings } from "@/lib/ledger"
import { room, type Room } from "@/lib/room"
import { monthUsage } from "@/lib/traffic"
import { trouble } from "@/lib/trouble"
import { cn } from "@/lib/utils"

/**
 * The distributions' logos, in a file of their own: 7 kB of outlines the first
 * paint does not wait on. Fetched as this module runs, so they are usually there
 * before the nodes are; until then their place is kept.
 */
const osIcons = chunk(() => import("@/components/OsIcon").then((m) => m.OsIcon))
osIcons.load().catch(() => {})
const OsIcon = late(osIcons, <span className="size-3 shrink-0" aria-hidden />)

/**
 * A node's name, as the link to its page: what the keyboard and a screen
 * reader reach a card or a table row by, and what a middle or modified click
 * opens in a new tab. A plain click goes on to the card or row around it,
 * which opens the page in place with its transition.
 */
export function NodeLink({ id, children }: { id: number; children: ReactNode }) {
  return (
    <a
      href={`/node/${id}`}
      className="outline-none"
      onClick={(e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) e.stopPropagation()
        else e.preventDefault()
      }}
    >
      {children}
    </a>
  )
}

// A node that has reported once has told the hub its shape -- cores, memory,
// disk -- and the hub retains its traffic totals whether connected or not. A node
// that never connected is the only case with nothing to show.
export function deployed(node: Node) {
  return node.cpu_cores > 0 || node.mem_total > 0
}

/**
 * Days until the node's term ends, as the hub counts them: it renews an online
 * node by its own calendar, and counting on the visitor's would show the node
 * expired for hours before that. Only a hub from before `expires_in` leaves the
 * count to the browser. null without a date.
 */
export function daysLeft(node: Node): number | null {
  return node.expires_in !== undefined ? node.expires_in : daysUntil(node.expires_at)
}

/**
 * The dot plus how long the machine has been up, or once it is gone, how long it
 * has been absent -- the first question asked of an offline node. Both are
 * durations, so the badge keeps its shape either way.
 */
export function Status({ node }: { node: Node }) {
  return <StatusBadge {...statusOf(node)} />
}

type Tone = "online" | "offline" | "fresh"

/**
 * What the badge says, as plain values: the uptime moves every push, but the
 * badge shows it in whole days, so most pushes leave these unchanged and the
 * badge as it was.
 */
function statusOf(node: Node): { word: string; label: string; full: string | undefined; tone: Tone } {
  const down = sinceSeen(node)
  // In one unit: "12 小时" reads at a glance where "12 小时 52 分" is a sentence
  // that crowds the node's name. The full figure is on hover.
  const word = node.online ? "在线" : deployed(node) ? "离线" : "未接入"
  const label = node.online ? (node.metrics ? briefly(node.metrics.uptime) : "") : deployed(node) && down >= 60 ? briefly(down) : ""
  const full = node.online ? (node.metrics ? `已运行 ${uptime(node.metrics.uptime)}` : "已连上，等待上报") : deployed(node) && down >= 60 ? `离线 ${uptime(down)}` : word
  return { word, label, full, tone: node.online ? "online" : deployed(node) ? "offline" : "fresh" }
}

const StatusBadge = memo(function StatusBadge({ word, label, full, tone, bare = false }: { word: string; label: string; full: string | undefined; tone: Tone; bare?: boolean }) {
  return (
    // Muted once it stops reporting: the figures on the page are genuine, merely
    // no longer current.
    <Badge
      data-tip={full}
      role="img"
      // The exact figure, shown on hover, read out with the rest.
      aria-label={[word, label, full !== word && full].filter(Boolean).join("，")}
      // On a card, without the outline: nine of them down a page looked like
      // buttons, and nothing happens to one that is pressed.
      className={cn("tnum shrink-0 gap-1.5 font-normal", bare && "h-5.5 border-0! px-px!", tone === "online" ? "text-foreground" : "text-muted-foreground")}
    >
      <span
        className={cn(
          "keep-colors size-1.5 rounded-full",
          tone === "online" ? "bg-online" : tone === "offline" ? "bg-offline" : "bg-muted-foreground/40",
        )}
      />
      {/* In a card narrower than 22 rem -- every column of a grid -- the dot
          says online and the word gives its room to the node's name. Not
          offline: its dot is 1.1:1 from the online one, too close to tell by
          colour alone. A wider card, and the node page, keep it. */}
      <span className={cn(label && tone === "online" && "@max-[22rem]:hidden")}>{word}</span>
      {label && <span>{label}</span>}
    </Badge>
  )
})

/**
 * Where the machine is: its flag, or the bare code for one the set lacks.
 * Compared on the country alone, since the node it is handed is a new object
 * whenever any figure of it moves.
 */
export const Country = memo(
  function Country({ node, className }: { node: Node; className?: string }) {
    if (!node.country) return null
    if (hasFlag(node.country)) return <Flag code={node.country} className={className} />
    return (
      <Badge className="shrink-0 font-normal text-muted-foreground">
        {node.country}
      </Badge>
    )
  },
  (a, b) => a.node.country === b.node.country && a.className === b.className,
)

// No date means nothing expires: a permanent host, or one with no renewal set. A
// blank corner asserts neither. Past the date is the page's red; within a week
// of it, the amber before the red.
function Expiry({ days }: { days: number | null }) {
  if (days === null) return <span className="text-xs text-muted-foreground" data-tip="没有到期日">长期</span>
  return (
    <span className={cn("tnum text-xs", expiryTone(days) || "text-muted-foreground")}>
      {expiryText(days)}
    </span>
  )
}

/**
 * What the node costs and what is left of it, the card's last row, counted
 * only in renminbi and dollars. A price billed in either stays as billed; one
 * billed in anything else is shown in the operator's counting currency, with
 * the original on hover. On the right, what the days until expiry are worth,
 * in that same currency, so every card's figure compares with the next.
 */
const Price = memo(function Price({ price, currency, billing_cycle, days, rates, primary }: {
  price: number
  currency: string
  billing_cycle: string
  days: number | null
  rates: Rates
  primary: "CNY" | "USD"
}) {
  const node = { price, currency, billing_cycle }
  const left = remaining(node, days)
  const code = currency.toUpperCase()
  const pick = (both: { cny: number; usd: number }, converted = false) => (primary === "CNY" ? priced(both.cny, "CNY", converted) : priced(both.usd, "USD", converted))
  const billed = node.price > 0 && code !== "CNY" && code !== "USD" ? convert(node.price, code, rates) : null
  const worth = left === null ? null : convert(left, code, rates)
  return (
    // In full ink on a card gone quiet too: what it costs is as true as it was.
    <LedgerLine name="费用" className="mt-2 text-foreground">
      <div className="flex items-baseline justify-between gap-1">
        <span
          className="tnum min-w-0 truncate"
          data-tip={node.price > 0 ? `账单 ${money(node.price, code)} / ${cycle(node.billing_cycle)}` : undefined}
          // Written out as it is billed, it says no more than the row does, but where that is cut short.
          data-tip-overflow={!billed && (node.price < 1000 || Number.isInteger(node.price)) ? "" : undefined}
        >
          {node.price > 0 ? (
            <>
              {billed ? pick(billed, true) : priced(node.price, code)}
              <span className="text-muted-foreground"> / {cycle(node.billing_cycle)}</span>
            </>
          ) : (
            <span className="text-muted-foreground">免费</span>
          )}
        </span>
        {left !== null && (
          <span
            className="tnum shrink-0"
            data-tip={`剩余 ${days} 天按当前价格折算${worth ? `：${money(worth.cny, "CNY")} ≈ ${money(worth.usd, "USD")}` : `：${money(left, code)}`}`}
          >
            <span className="text-muted-foreground">剩余 </span>
            {worth ? pick(worth, code !== primary) : priced(left, code)}
          </span>
        )}
      </div>
    </LedgerLine>
  )
})

/**
 * The line under a node's name, on its card and in the table: what the operator
 * wants a visitor to know about it, in their words, then what kind of machine
 * it is. The kind is there whole or not at all: where the remark leaves it no
 * room it wraps out of the one line shown, though a screen reader still has it.
 * A line of its own for the remark left every card without one a line of nothing.
 */
export function About({ remark, kind }: { remark: string | undefined; kind: string }) {
  if (!remark) return <span className="block truncate">{kind}</span>
  return (
    <span className="flex h-[1lh] min-w-0 flex-wrap overflow-clip" data-tip={`${remark}\n${kind}`}>
      <span className="max-w-full truncate">{remark}</span>
      <span className="whitespace-pre"> · {kind}</span>
    </span>
  )
}

/**
 * Who and where the node is, and its state: the card's head, compared on the
 * plain values it shows, so the pushes that move only the figures below leave
 * it as it was.
 */
const CardHead = memo(function CardHead({ node, name, os, virt, arch, remark, days, status }: {
  /** For the flag, which reads its country alone. */
  node: Node
  name: string
  os: string
  virt: string
  arch: string
  remark: string | undefined
  days: number | null
  status: ReturnType<typeof statusOf>
}) {
  const kind = os ? [virt !== "none" && virt, arch].filter(Boolean).join(" · ") : "等待首次上报"
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        {/* As tall as the badge opposite, so the two second lines sit level. */}
        <div className="flex h-5.5 min-w-0 items-center gap-1.5">
          <Country node={node} />
          <h3 className="truncate font-medium @max-[20rem]:text-[14px] @max-[20rem]:tracking-tight" data-tip={name} data-tip-overflow="">
            <NodeLink id={node.id}>{name}</NodeLink>
          </h3>
        </div>
        <p className="mt-1 flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
          {os && <OsIcon os={os} />}
          <About remark={remark} kind={kind} />
        </p>
      </div>
      {/* State right, identity left, one line each. */}
      <div className="flex shrink-0 flex-col items-end gap-1">
        <StatusBadge {...status} bare />
        <Expiry days={days} />
      </div>
    </div>
  )
}, (a, b) =>
  a.node.country === b.node.country && a.name === b.name && a.os === b.os && a.virt === b.virt && a.arch === b.arch && a.remark === b.remark &&
  a.days === b.days && a.status.word === b.status.word && a.status.label === b.status.label && a.status.full === b.status.full && a.status.tone === b.status.tone)

/** "Used / total", the total alone once it is silent, a dash where no size was ever reported. */
const capacity = ({ used, total }: Room) =>
  !(total > 0) ? "—" : used === undefined ? bytes(total) : pair(used, total)

/** What the machine uses now, of what it has, in full: at the head of its page. Its card says it in a row each (Ledger). */
export function Meters({ node, className }: { node: Node; className: string }) {
  const m = node.metrics
  const used = monthUsage(node)
  const mem = room(node, "mem")
  const disk = room(node, "disk")
  return (
    <div className={cn("grid", className)}>
      {/* The core count belongs beside the word CPU: it is what the
          percentage and the load averages are both measured against. */}
      <Meter
        label={node.cpu_cores > 0 ? `CPU ${node.cpu_cores} 核` : "CPU"}
        pct={m ? m.cpu : null}
        foot={m ? `负载 ${loads(m.load)}` : "—"}
      />
      <Meter
        label="内存"
        pct={mem.pct}
        foot={capacity(mem)}
      />
      <Meter
        label="硬盘"
        pct={disk.pct}
        foot={capacity(disk)}
      />
      <Meter
        label="流量"
        pct={node.traffic_limit > 0 ? percent(used, node.traffic_limit) : null}
        empty={FOREVER}
        warn={TRAFFIC_WARN}
        // Without a limit, what has been used alone: the word is above it.
        foot={node.traffic_limit > 0 ? pair(used, node.traffic_limit, node.traffic_base) : trafficBytes(used, node.traffic_base)}
      />
    </div>
  )
}

/** In at the row's one end and out at its other, where the price and what is left of it stand too. */
function InOut({ name, rx, tx, className }: { name: string; rx: string; tx: string; className?: string }) {
  return (
    <LedgerLine name={name} className={className}>
      {/* On two lines where the reader's own size of type leaves no room for one: by
          the card's width, not the figures', or its height came and went with them. */}
      <div className="tnum flex justify-between gap-x-2 whitespace-nowrap @max-[15rem]:flex-col" role="img" aria-label={`下行 ${rx}，上行 ${tx}`}>
        <span><span className="text-muted-foreground">↓</span> {rx}</span>
        <span><span className="text-muted-foreground">↑</span> {tx}</span>
      </div>
    </LedgerLine>
  )
}

/**
 * One node, as a card. Memoised: the list hands it the node object the last
 * push left unchanged (see reuseNodes) and one onOpen for every card, taking the
 * id, so a card whose node did not move is skipped outright, and one whose did
 * draws again only the parts that changed.
 */
export const NodeCard = memo(function NodeCard({ node, authed, price, rates, primary, onOpen }: {
  node: Node
  /** Whether the reader runs the site, and can do something about a node not set up. */
  authed: boolean
  /** Whether to draw the price row: the operator's setting, and some node having a price. */
  price: boolean
  rates: Rates
  primary: "CNY" | "USD"
  onOpen: OpenNode
}) {
  const m = node.metrics
  const days = daysLeft(node)

  return (
    <Card
      // Anywhere on the card opens the node, for a mouse or a finger; for the
      // keyboard and a screen reader the way in is the link on its name
      // (NodeLink). The card itself was a button holding another (the latency
      // strip), named by all 188 characters of its text, which changed with
      // every push.
      onPointerEnter={(e) => {
        if (!(e.target as Element).closest?.("[data-ping-open]")) onIntentEnter(e.pointerType, node.id, "resources")
      }}
      onPointerLeave={() => cancelIntentPrefetch(node.id, "resources")}
      onPointerDown={(e) => {
        if (!(e.target as Element).closest?.("[data-ping-open]")) onIntentDown(e.pointerType, e.button, node.id, "resources")
      }}
      onClick={() => onOpen(node.id)}
      // Where the page returns focus on coming back from this node's page.
      data-node={node.id}
      data-frame={deployed(node) ? "card" : "new"}
      // min-w-0: a grid item sizes to its content unless told otherwise, and the
      // OS line below does not wrap, so on a phone the card would grow past its
      // column and scroll the page sideways. The truncate inside only takes effect
      // once the card is allowed to be narrower.
      //
      // content-visibility: a push re-renders every card whose figures moved,
      // and on a phone styling and laying out the thirty cards below the fold
      // took most of each push's frame. Off screen the browser now skips them,
      // holding each at its last measured height, so the scrollbar does not jump
      // as they come into view; until it has one, at what it is taken for, less its
      // padding (lib/frame.ts).
      //
      // The link's focus is drawn as a ring round the whole card rather than
      // the 1px outline every element gets, which was lost against the card's
      // own border.
      className={cn(
        "@container min-w-0 cursor-pointer flex-col p-4 transition-colors hover:border-ring has-[a:focus-visible]:border-ring has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-focus",
        "[content-visibility:auto]",
        // Gone quiet: a red edge and a faint red wash, so it is found at a glance
        // in a grid of live ones.
        !node.online && deployed(node) ? "border-hot/40 bg-[color-mix(in_srgb,var(--hot)_5%,var(--card))]" : "bg-card",
      )}
      style={{ containIntrinsicBlockSize: `auto calc(${cardRoom(node.id)}px - 2rem - 2px)` }}
    >
      <CardHead
        node={node}
        name={node.name}
        os={node.os}
        virt={node.virt}
        arch={node.arch}
        remark={node.public_remark}
        days={days}
        status={statusOf(node)}
      />

      {/* One layout for both states: a disconnected node still knows its
          cores, memory, disk size and traffic totals, and showing those with
          the live figures blank beats a stretched card with one line in it. */}
      {deployed(node) ? (
        // The last figures it reported, set in the quieter ink with their bars
        // faded. The badge already says it is offline, and the card's red edge
        // marks it; a label set over the figures would hide the very ones still
        // worth reading. Only the bars fade: fading the text as well left it
        // near 2:1 against the card, too faint to read.
        <div className={cn(LEDGER, "mt-3.5", !node.online && "text-muted-foreground [&_.bg-muted]:opacity-40")}>
          {readings(node).map((r) => <LedgerMeter key={r.label} {...r} />)}
          <InOut name="网速" className="mt-2" rx={m ? rate(m.net_rx) : "—"} tx={m ? rate(m.net_tx) : "—"} />
          <InOut name="累计" className="text-muted-foreground" rx={trafficBytes(node.total_rx, node.traffic_base)} tx={trafficBytes(node.total_tx, node.traffic_base)} />
          <CardPing id={node.id} onOpen={onOpen} />
          {price && (
            <Price
              price={node.price}
              currency={node.currency}
              billing_cycle={node.billing_cycle}
              days={days}
              rates={rates}
              primary={primary}
            />
          )}
        </div>
      ) : (
        /* Never connected: nothing to plot, so the card stays short rather than
           padding out to match its neighbours. */
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
          {authed ? "还没有接入。在后台生成安装命令并执行一次。" : "还没有接入，首次上报后显示数据。"}
        </p>
      )}
    </Card>
  )
})

/**
 * A card until there is a node to put on it, as tall as the last one there was: each of
 * its rows, as blanks. Shorter than `usual`, it is one without probes, or never set up.
 */
export function CardFrame({ height = 0, usual = 0, strips, price }: { height?: number; usual?: number; strips: number; price: boolean }) {
  const inOut = <div className="flex h-4 items-center justify-between"><span className="blank h-2.5 w-14" /><span className="blank h-2.5 w-14" /></div>
  const name = <span className="blank block h-2.5 w-6" />
  return (
    <Card className="min-w-0 flex-col overflow-hidden bg-card p-4 [content-visibility:auto]" style={{ height: height || "20.5rem" }}>
      <div className="wait">
        <div className="flex h-5.5 items-center justify-between gap-3">
          <span className="blank h-3.5 w-32" />
          <span className="blank h-2.5 w-10" />
        </div>
        <div className="mt-1 flex h-4 items-center"><span className="blank h-2.5 w-20" /></div>
        <div className={cn(LEDGER, "mt-3.5", height && height < usual / 2 && "invisible")}>
          {[0, 1, 2, 3].map((i) => <LedgerLine key={i} name={name}><div className="flex h-4 items-center gap-2"><span className="blank h-1 flex-1" /><span className="blank ml-3 h-2.5 w-20" /></div></LedgerLine>)}
          <LedgerLine name={name} className="mt-2">{inOut}</LedgerLine>
          <LedgerLine name={name}>{inOut}</LedgerLine>
          {strips > 0 && height >= usual && <div className="mt-2"><PingFrame rows={strips} /></div>}
          {price && <LedgerLine name={name} className="mt-2">{inOut}</LedgerLine>}
        </div>
      </div>
    </Card>
  )
}

const HEAD = "relative mx-auto w-full max-w-[82.5rem] px-4 pt-2 pb-8 sm:px-6 sm:pb-10 lg:pt-4 lg:pb-12 [.tall-scene_&]:pb-15 [.tall-scene_&]:sm:pb-16 [.tall-scene_&]:lg:pb-20"
const NAME = "min-w-0 text-2xl font-medium tracking-tight break-words sm:text-4xl"

/** The way back to the list, over a node's name. */
function Back({ onBack }: { onBack: () => void }) {
  return (
    <button type="button" onClick={onBack} className="tap -mx-1.5 mb-3 inline-flex min-h-10 items-center gap-1.5 rounded-md px-1.5 text-sm text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-focus sm:mb-5 sm:min-h-6 touch:min-h-10">
      <BackIcon className="size-4" /> 全部节点
    </button>
  )
}

/** The head of a node's page until it is known which, `height` tall where it was that as the page was last left. */
export function NodeHeadFrame({ height, onBack }: { height?: number; onBack: () => void }) {
  return (
    <section data-pond-avoid="" data-pond-dim="box" data-sky-dim="" className={cn(HEAD, "overflow-clip")} style={{ height }}>
      <Back onBack={onBack} />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2" aria-hidden>
        <div className={NAME}><span className="wait blank my-[0.24lh] block h-[0.52lh] w-56 max-w-full" /></div>
        {/* Its badges, on a phone the last of them on a line of its own, as most are. */}
        <span className="wait blank h-5.5 w-20 rounded-full!" />
        <span className="wait blank h-5.5 w-22 rounded-full!" />
      </div>
    </section>
  )
}

/**
 * A node's name and state, large, at the head of its page: on the water above
 * the sheet of facts and charts, as the overview is above the list. With the
 * operator's line for visitors under it, whole.
 */
export function NodeHead({ node, onBack }: { node: Node; onBack: () => void }) {
  return (
    // Deeper under the realm, whose graves otherwise stand behind the badges.
    <section data-pond-avoid="" data-pond-dim="box" data-sky-dim="" data-frame="node" className={HEAD}>
      <Back onBack={onBack} />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {/* Top-aligned, the flag set on the first line's middle: centred, it
            would hang between the lines of a name that wraps on a phone. */}
        <div className="flex min-w-0 items-start gap-3">
          {node.country && (
            <span className="mt-1.5 flex shrink-0 sm:mt-2">
              {/* In proportion to the name beside it, at the flag's own 3:2. */}
              <Country node={node} className="h-5 w-7.5 rounded-[3px] sm:h-6 sm:w-9" />
            </span>
          )}
          <h1 className={NAME}>{node.name}</h1>
        </div>
        <Status node={node} />
        {/* What the head of the list said of it, where the press on it lands;
            that it is offline the badge before has said. */}
        {trouble(node).slice(hasStatus(node, "offline") ? 1 : 0).map(({ text, tone }) => (
          <Badge key={text} className={cn("tnum font-normal", tone === "hot" ? "text-hot" : "text-warn")}>{text}</Badge>
        ))}
        {node.agent_version && <Badge className="tnum font-normal text-muted-foreground">agent {node.agent_version}</Badge>}
        {node.group && <Badge className="max-w-full font-normal text-muted-foreground"><span className="truncate">{node.group}</span></Badge>}
      </div>
      {!deployed(node) && <p className="mt-3 text-sm text-muted-foreground">等待首次上报</p>}
      {node.public_remark && (
        <p className="mt-4 max-w-2xl border-l-2 border-marker/60 pl-3 text-sm leading-relaxed break-words">
          {node.public_remark}
        </p>
      )}
    </section>
  )
}
