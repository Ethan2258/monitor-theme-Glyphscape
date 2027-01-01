import { memo, startTransition, useEffect, useMemo, useRef, useState } from "react"
import { InIcon, OutIcon } from "@/components/icons"

import { daysLeft, deployed } from "@/components/NodeCard"
import { Regions, RegionsFrame } from "@/components/Regions"
import { fillTurn, isFilling, onFill, SPEED_WINDOW, throughput, type Node } from "@/lib/api"
import { useArrival } from "@/lib/arrive"
import { monthly, rateLine, remaining, sum, type Rates } from "@/lib/cost"
import { cancelFrame, requestBeat } from "@/lib/beat"
import { cancelIntentPrefetch, onIntentDown, onIntentEnter, prefetchDetailHistory } from "@/lib/detail-cache"
import { expiryText, expiryTone, price, rate, share, trafficBytes } from "@/lib/format"
import { HOT } from "@/lib/filter"
import type { Waiting } from "@/lib/frame"
import { whenStill } from "@/lib/still"
import { headlines } from "@/lib/trouble"
import { cn, showList } from "@/lib/utils"
import { awaited, wake, WATER } from "@/lib/wake"

/**
 * A figure that rolls to each new value over about half a second, easing out,
 * rather than jumping every two seconds. Only this span redraws while it rolls,
 * in step with the scene behind it (lib/beat.ts);
 * with reduced motion it jumps.
 */
const STILL = matchMedia("(prefers-reduced-motion: reduce)")
function useRoll(target: number, ms = 550): number {
  const [shown, setShown] = useState(target)
  const now = useRef(target)
  const still = STILL.matches || document.hidden
  useEffect(() => {
    if (still) {
      now.current = target
      return
    }
    const from = now.current
    const start = performance.now()
    let frame = 0
    const step = (t: number) => {
      if (document.hidden) {
        now.current = target
        setShown(target)
        return
      }
      const k = Math.min(1, (t - start) / ms)
      const value = from + (target - from) * (1 - (1 - k) ** 3)
      now.current = value
      setShown(value)
      if (k < 1) frame = requestBeat(step)
    }
    frame = requestBeat(step)
    return () => cancelFrame(frame)
  }, [target, ms, still])
  return still ? target : shown
}

function RollingFigure({ value, format, className }: { value: number; format: (n: number) => string; className?: string }) {
  return <Figure text={format(useRoll(value))} className={className} />
}

// A figure and its unit, set apart: "24.2 KB/s" as 24.2 and KB/s.
//
// `data-roll`: the scenes behind the head of the page re-measure what lies over
// them once the figure settles, not on each of its frames (lib/pond.ts).
//
// The point is drawn in: a monospace gives it a digit's width, which at this
// size read "7 . 8".
function Figure({ text, className }: { text: string; className?: string }) {
  const at = text.lastIndexOf(" ")
  const figure = at < 0 ? text : text.slice(0, at)
  const point = figure.indexOf(".")
  return (
    <span data-roll="" className={cn("tnum whitespace-nowrap", className)}>
      {point < 0 ? figure : <>{figure.slice(0, point)}<span className="-mx-[0.13em]">.</span>{figure.slice(point + 1)}</>}
      {at >= 0 && <span className="ml-1 text-[0.5em] font-normal text-muted-foreground">{text.slice(at + 1)}</span>}
    </span>
  )
}

/** Whether the line's history is on its way; draws again as it starts and as it is in. */
function useFilling(): boolean {
  const [, setTurn] = useState(fillTurn)
  useEffect(() => {
    const draw = () => whenStill("fill", () => startTransition(() => setTurn(fillTurn())))
    // One may have ended between the first render and here.
    draw()
    return onFill(draw)
  }, [])
  return isFilling()
}

/** Nothing at `from`, whole a seventh of the width on, or half-way along a line that ends, at `to`, before two of those. */
const fadeIn = (from: number, to: number) => `linear-gradient(to right, transparent ${from}%, #000 ${from + Math.min(14, (to - from) / 2)}%)`

/**
 * The fleet's throughput over the last ten minutes, as a wake on still water:
 * what goes out above the waterline, what comes in below it, as their arrows
 * point (lib/wake.ts). The past fades out where the lines begin; at the right
 * edge a dot marks each line where it is now. Beneath, the highest of either, so
 * that the line has a measure.
 */
const Wake = memo(function Wake({ series, filling }: { series: ReturnType<typeof throughput>; /** Null where that is not to be had: nothing is said of it then. */ filling: boolean | null }) {
  const line = useMemo(() => wake(series, SPEED_WINDOW), [series])
  const drawn = awaited(line, !!filling) ? null : line
  const lines = useRef<HTMLDivElement>(null)
  useArrival(lines, !!drawn)
  // Where the water changes: still up to the first of these, dashed to the second, and so on.
  const water = [0, ...(drawn?.gaps ?? [[0, 100]]).flat(), 100]
  return (
    <div className="mt-4">
      <div className="relative h-14 sm:h-20">
        {/* The water itself, dashed wherever there is no line: all of it until
            the hub's history is in, or without one until the second push. The
            stretches are cut from lines of the whole width: dashes are fitted to
            the length of theirs, and one that grew at each push flickered. */}
        {water.slice(1).map((to, i) => to > water[i] && (
          <div
            key={i}
            className={cn("absolute inset-x-0 top-1/2 border-t", i % 2 ? "border-dashed border-foreground/35" : "border-foreground/20")}
            style={water.length > 2 ? { clipPath: `inset(-1px ${100 - to}% -1px ${water[i]}%)` } : undefined}
          />
        ))}
        {drawn && (
          <div ref={lines} className="absolute inset-0">
            <svg
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              className="absolute inset-0 size-full"
              style={{ maskImage: fadeIn(drawn.from, drawn.to) }}
              aria-hidden
            >
              <defs>
                {/* Deepest at the highest there is, thinning out towards the water. */}
                <linearGradient id="wake-tx" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2={WATER}>
                  <stop offset="0" stopColor="var(--tx)" stopOpacity="0.3" />
                  <stop offset="1" stopColor="var(--tx)" stopOpacity="0.03" />
                </linearGradient>
                <linearGradient id="wake-rx" gradientUnits="userSpaceOnUse" x1="0" y1="100" x2="0" y2={WATER}>
                  <stop offset="0" stopColor="var(--rx)" stopOpacity="0.3" />
                  <stop offset="1" stopColor="var(--rx)" stopOpacity="0.03" />
                </linearGradient>
              </defs>
              <path d={drawn.up.area} fill="url(#wake-tx)" />
              <path d={drawn.down.area} fill="url(#wake-rx)" />
              <path d={drawn.up.line} fill="none" stroke="var(--tx)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
              <path d={drawn.down.line} fill="none" stroke="var(--rx)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
            </svg>
            {/* Outside the drawing, whose box is stretched and would make them
                ovals. With next to nothing moving each rests on its own side of
                the water, where at the lines' ends one hid the other. */}
            {drawn.live && <span className="keep-colors absolute -right-0.75 size-1.5 -translate-y-1/2 rounded-full bg-tx" style={{ top: `min(${drawn.up.now[1]}%, ${WATER}% - 3px)` }} />}
            {drawn.live && <span className="keep-colors absolute -right-0.75 size-1.5 -translate-y-1/2 rounded-full bg-rx" style={{ top: `max(${drawn.down.now[1]}%, ${WATER}% + 3px)` }} />}
          </div>
        )}
      </div>
      <div className="mt-1.5 flex justify-between gap-x-3 text-[11px] whitespace-nowrap text-muted-foreground">
        {drawn ? (
          <>
            <span>十分钟前</span>
            <span className="tnum">最高 ↓ {rate(drawn.peak.rx)} ↑ {rate(drawn.peak.tx)}</span>
            <span>现在</span>
          </>
        ) : filling === null ? "\u00a0" : filling ? "正在读取最近十分钟的网速…" : "还没有最近十分钟的网速"}
      </div>
    </div>
  )
})

/**
 * The columns both rows of figures stand in, the two speeds and what matters
 * beneath them, whatever the figures are: as wide as what was in them, the second
 * speed moved sideways with every digit the first gained or lost. Two on a phone,
 * and below 1280 where the globe stands beside; else as many as there are of what
 * matters, more of the row for one that is two figures, or a name.
 */
const COLUMNS = "grid grid-cols-2 gap-x-4 sm:gap-x-0 sm:max-md:gap-x-3 lg:max-xl:gap-x-8"
/** The first holds both figures of the traffic at their longest, "↓89.8 GB ↑92.2 GB": where they took one line or two by the hour, the list below moved with them. */
const columns = (cost: boolean) => cn(COLUMNS, cost ? "sm:grid-cols-[minmax(10.75rem,1.5fr)_1.3fr_1fr_1fr]" : "sm:grid-cols-[1.5fr_1.3fr]", "lg:max-xl:grid-cols-2")
/** One of them, and what sets the lower row's apart: a hairline before each but the first, just outside, so that both rows begin where the column does. */
const COLUMN = "min-w-0 sm:not-first:pl-5 lg:max-xl:not-first:pl-0"
const RULED = "sm:not-first:-ml-px sm:not-first:border-l lg:max-xl:not-first:ml-0 lg:max-xl:not-first:border-l-0"

/** One figure of the row beneath: a label, the figure, and a quieter line under it. */
function Stat({ label, tip, children, foot }: { label: string; tip?: string; children: React.ReactNode; foot?: React.ReactNode }) {
  return (
    <div className={cn(COLUMN, RULED)}>
      <dt className="text-xs text-muted-foreground" data-tip={tip}>{label}</dt>
      {/* The figures' own font sits a pixel off the text's and made its line that
          much taller: held to the line's height, so the lines beneath line up. */}
      <dd className="mt-1 text-lg/tight font-medium sm:mt-1.5 [&_.tnum]:leading-none">{children}</dd>
      {foot && <dd className={cn("tnum mt-1 text-xs text-muted-foreground", typeof foot === "string" && "truncate")}>{foot}</dd>}
    </div>
  )
}

/** How fast the fleet is moving data right now, each way; null until that is known. */
function Speeds({ now, cost }: { now: { rx: number; tx: number } | null; cost: boolean }) {
  return (
    // One above the other by the room there is for the longest: by that of the
    // moment, the list below moved with them.
    <div className={cn(columns(cost), "mt-5 gap-y-4 max-[20rem]:grid-cols-1 sm:mt-7")}>
      {[
        { label: "下行", value: now?.rx, Icon: InIcon, tone: "text-rx" },
        { label: "上行", value: now?.tx, Icon: OutIcon, tone: "text-tx" },
      ].map(({ label, value, Icon, tone }) => (
        <div key={label} className={COLUMN}>
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            {/* Also the key to the line beneath: its colour, and the side of the water it is on. */}
            <Icon className={cn("size-3.5", tone)} />
            实时{label}
          </div>
          <div className="mt-1.5 text-3xl/none sm:text-4xl/none md:text-5xl/none">
            {value === undefined
              ? <span className="flex h-[1em] items-center"><span className="wait blank h-[0.72em] w-[5.4ch]" /></span>
              : <RollingFigure value={value} format={rate} className="block font-medium tracking-tight" />}
          </div>
        </div>
      ))}
    </div>
  )
}

/** What matters beneath, a figure a column. Tighter on a phone, where the overview and the chips all come before the first card. */
const stats = (cost: boolean) => cn(columns(cost), "mt-5 gap-y-3 sm:mt-8 sm:gap-y-6")

/** What went in and what came out: always on a line each where a phone's column is too narrow for both at their longest, and apart where it has the room. */
function InOut({ rx, tx, quiet }: { rx: string; tx: string; quiet?: string }) {
  return (
    <>
      <span className="whitespace-nowrap">↓<span className="md:ml-[0.12em]">{rx}</span></span>{" "}
      <span className={cn("whitespace-nowrap max-[22.2rem]:block md:ml-[0.4em]", quiet)}>↑<span className="md:ml-[0.12em]">{tx}</span></span>
    </>
  )
}

/** Not at the day's rate, an amount's name says so, whole at every width: a line of its own moved the list once the rate came in, and beneath it was cut short. */
const amountOf = (label: string, rates: Rates, count: number) => (rates.live || !count ? { label } : { label: `${label}（参考）`, tip: rateLine(rates) })

/** The overview until the hub has answered: all of it that is known ahead, and blanks for what is not. */
function OverviewFrame({ size, failed, cost, rates }: Omit<Waiting, "frame"> & { cost: boolean; rates: Rates }) {
  const names: { label: string; tip?: string }[] = [
    { label: "今日流量" },
    { label: "最近到期" },
    ...(cost ? [amountOf("月均支出", rates, 1), amountOf("剩余价值", rates, 1)] : []),
  ]
  return (
    <div data-pond-avoid="" data-pond-dim="box" data-sky-dim="" className="min-w-0" aria-hidden>
      <div className="min-h-7" style={{ minHeight: size?.lead }}><span className="wait blank block h-7 w-30 rounded-full!" /></div>
      <Speeds now={null} cost={cost} />
      <Wake series={NO_LINE} filling={failed ? null : true} />
      <dl className={cn(stats(cost), "content-start")} style={{ minHeight: size?.stats }}>
        {names.map((name) => (
          <Stat key={name.label} {...name} foot={<span className="wait blank inline-block h-[0.7em] w-20 max-w-full" />}>
            <span className="wait blank inline-block h-[0.72em] w-24 max-w-full" />
          </Stat>
        ))}
      </dl>
    </div>
  )
}
const NO_LINE: ReturnType<typeof throughput> = []

/** An amount in the operator's counting currency, the other one beneath it. */
function inOrder({ cny, usd, primary }: { cny: number; usd: number; primary: "CNY" | "USD" }) {
  // As on the cards, without the cents from a thousand up, and from a million in 万: they ran out of the column.
  const amount = (n: number, currency: string) => (n < 1e6 ? price(n, currency) : `${price(Math.round(n / 1e4), currency)} 万`)
  const both = [amount(cny, "CNY"), amount(usd, "USD")]
  if (primary === "USD") both.reverse()
  return { first: both[0], second: both[1] }
}

/** How many machines in trouble the head of the page names. */
const NAMED = 3

/**
 * A node's name among the figures, a way into its page. While the pointer rests
 * on it, what it leads to is fetched ahead, for whichever node it now names: the
 * busiest changes under a still pointer.
 */
function NodeName({ node, onOpen, onPrefetch, block = false }: { node: Node; onOpen?: (id: number) => void; onPrefetch?: () => void; block?: boolean }) {
  const hovering = useRef(false)
  const { id, name } = node
  useEffect(() => {
    if (hovering.current) void prefetchDetailHistory(id, "resources")
  }, [id])
  // Among the stats a long one takes a second line on a phone, where the
  // traffic beside it has three.
  // Cut on a box of its own: in the button, whose padding is a finger's room,
  // the line after the last one kept showed at its foot.
  const words = <span className={cn("block truncate", block && "max-sm:line-clamp-2 max-sm:break-words max-sm:whitespace-normal")} data-tip={onOpen ? undefined : name} data-tip-overflow={onOpen ? undefined : ""}>{name}</span>
  const shape = block ? "block max-w-full" : "min-w-0 max-w-[16rem] text-foreground"
  if (!onOpen) return <span className={shape}>{words}</span>
  return (
    <button
      type="button"
      onPointerEnter={(e) => {
        hovering.current = e.pointerType === "mouse"
        onPrefetch?.()
        onIntentEnter(e.pointerType, id, "resources")
      }}
      onPointerLeave={() => {
        hovering.current = false
        cancelIntentPrefetch()
      }}
      onPointerDown={(e) => { onPrefetch?.(); onIntentDown(e.pointerType, e.button, id, "resources") }}
      onFocus={() => { onPrefetch?.(); void prefetchDetailHistory(id, "resources") }}
      onClick={() => onOpen(id)}
      // In a row of several, only as far as half-way to the next: at more, the
      // foot of one machine's name opened the one under it.
      className={cn(shape, block ? "touch:-my-3.5 touch:py-3.5" : "touch:-my-1.5 touch:py-1.5", "touch:relative cursor-pointer rounded-xs text-left underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-focus")}
      data-tip={`查看 ${name} 详情`}
    >
      {words}
    </button>
  )
}

/**
 * The overview, set straight on the water at the head of the page: how many
 * nodes are up and what is wrong with which, how fast the fleet is moving data right now, and a row of what
 * matters beneath -- today's traffic, what expires next, what the fleet costs a
 * month, and what is left of what has been paid.
 *
 * Every figure is of `nodes`, which is whatever the list below is narrowed to.
 * The block is `data-pond-avoid`: the fish swim round it and fade beneath it;
 * and `data-sky-dim`: the ghosts drift through it, fading under the text.
 */
function Overview({ nodes, cost, rates, primary, onOpen, onPrefetch }: {
  nodes: Node[]
  cost: boolean
  rates: Rates
  primary: "CNY" | "USD"
  onOpen?: (id: number) => void
  onPrefetch?: () => void
}) {
  const online = nodes.filter((n) => n.online)
  const offline = nodes.filter((n) => !n.online && deployed(n))
  const add = (pick: (n: Node) => number) => nodes.reduce((total, n) => total + pick(n), 0)
  // Mixed providers have no shared base. Keep the existing 1024 display for their sum.
  const trafficBase = nodes.every((n) => n.traffic_base === 1000) ? 1000 : 1024
  const filling = useFilling()
  // Summed once, for the live figures and for the line beneath them.
  const history = throughput(nodes.map((n) => n.id))
  const now = history.at(-1) ?? { rx: 0, tx: 0 }
  // What is wrong, and with which machine, before anything else: a node over its
  // quota and a week from expiry stood under a line that read "CPU 最高 5.5 %".
  const wrong = headlines(nodes)
  const busiest = wrong.length ? null : online.reduce<Node | null>(
    (top, n) => (n.metrics && (!top || n.metrics.cpu > top.metrics!.cpu) ? n : top),
    null,
  )
  const link = { onOpen, onPrefetch }

  const spend = sum(nodes.flatMap((n) => {
    const amount = monthly(n)
    return amount === null ? [] : [{ amount, currency: n.currency }]
  }), rates)
  const left = sum(nodes.flatMap((n) => {
    const amount = remaining(n, daysLeft(n))
    return amount === null ? [] : [{ amount, currency: n.currency }]
  }), rates)
  const next = nodes
    .flatMap((n) => {
      const days = daysLeft(n)
      return days === null ? [] : [{ node: n, days }]
    })
    .sort((a, b) => a.days - b.days)[0]

  const spent = inOrder({ cny: spend.cny, usd: spend.usd, primary })
  const kept = inOrder({ cny: left.cny, usd: left.usd, primary })
  const missing = [...new Set([...spend.missing, ...left.missing])]
  return (
    <div data-pond-avoid="" data-pond-dim="box" data-sky-dim="" className="min-w-0">
      {/* The busiest always beside the count, its name cut to the room there is: on a
          line of its own where that was long, the list below moved as another took over.
          In very large type always on one: the figure alone ran out of the page. */}
      <p data-frame="lead" className={cn("flex items-center gap-x-3 gap-y-2 sm:gap-x-4 touch:gap-y-3 text-sm text-muted-foreground", busiest ? "max-[20rem]:flex-wrap" : "flex-wrap")}>
        <span className="inline-flex h-7 shrink-0 items-center gap-2 rounded-full border bg-card/80 px-3 shadow-xs">
          <span className={cn("keep-colors size-2 rounded-full", offline.length ? "bg-hot" : "bg-online")} />
          <span>
            <span className="tnum text-foreground">{online.length}</span>
            <span className="tnum"> / {nodes.length}</span> 台在线
            {offline.length > 0 && <span className="text-hot"> · {offline.length} 台离线</span>}
          </span>
        </span>
        {wrong.slice(0, NAMED).map(({ node, found }) => (
          // What is wrong goes under the name before the name is cut short.
          <span key={node.id} className="flex min-w-0 max-w-full flex-wrap items-baseline gap-x-2">
            <NodeName node={node} {...link} />
            <span className="tnum min-w-0">
              {found.map(({ text, tone }, i) => (
                <span key={i} className={tone === "hot" ? "text-hot" : "text-warn"}>{i > 0 && " · "}{text}</span>
              ))}
            </span>
          </span>
        ))}
        {/* The rest are a press away: the chips over the list pick them out by what is wrong. */}
        {wrong.length > NAMED && (
          <button type="button" onClick={showList} className="tnum cursor-pointer touch:relative touch:-my-1.5 touch:py-1.5 rounded-xs underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-focus">
            另有 {wrong.length - NAMED} 台有问题
          </button>
        )}
        {busiest?.metrics && (
          <span className="flex min-w-0 items-baseline gap-2 max-[20rem]:w-full">
            <NodeName node={busiest} {...link} />
            <span className={cn("tnum shrink-0", busiest.metrics.cpu >= HOT && "text-hot")}>CPU 最高 {share(busiest.metrics.cpu)}</span>
          </span>
        )}
      </p>

      <Speeds now={now} cost={cost} />
      <Wake series={history} filling={filling} />

      <dl data-frame="stats" className={stats(cost)}>
        <Stat label="今日流量" foot={
          <span>累计 <InOut rx={trafficBytes(add((n) => n.total_rx), trafficBase)} tx={trafficBytes(add((n) => n.total_tx), trafficBase)} /></span>
        }>
          {/* Both at their longest fill the column, down to where each takes a line of its own (`InOut`). */}
          <span className="tnum max-sm:text-[min(1rem,4.9vw-0.147rem)]/none max-[22.2rem]:text-base/none">
            <InOut rx={trafficBytes(add((n) => n.day_rx), trafficBase)} tx={trafficBytes(add((n) => n.day_tx), trafficBase)} quiet="text-muted-foreground" />
          </span>
        </Stat>
        <Stat
          label="最近到期"
          // How soon, as the figure it is, with whose beneath: a name here set
          // a word among three amounts.
          foot={next ? <span className="relative -top-px block font-sans [word-spacing:normal]"><NodeName node={next.node} {...link} block /></span> : "都没有到期日"}
        >
          {next ? <span className={cn("tnum", expiryTone(next.days))}>{next.days > 0 ? `${next.days} 天后` : expiryText(next.days)}</span> : "—"}
        </Stat>
        {cost && (
          <Stat {...amountOf("月均支出", rates, spend.count)} foot={spend.count ? spent.second : "还没有填写价格"}>
            <span className="tnum">{spend.count ? spent.first : "—"}</span>
          </Stat>
        )}
        {cost && (
          <Stat {...amountOf("剩余价值", rates, left.count)} foot={left.count ? kept.second : "没有可折算的"}>
            <span className="tnum">{left.count ? kept.first : "—"}</span>
          </Stat>
        )}
      </dl>

      {/* The rate they are counted at is at the foot of the page. */}
      {cost && missing.length > 0 && (
        <p className="tnum mt-3 text-[11px] text-muted-foreground sm:mt-5">{missing.join("、")} 无汇率，未计入</p>
      )}
    </div>
  )
}

/**
 * The head of the home page, on the water: the overview beside the globe.
 * `nodes` are the nodes shown below; `scope` the ones the globe offers, which
 * the group tab narrows but the country does not, so another country is always
 * a click away.
 */
// Memoised: every prop is stable while the list is only being searched or a
// card hovered, so the overview and the globe redraw only when a push or a
// filter changes what they show.
export const Hero = memo(function Hero({ waiting, nodes, scope, region, onRegion, onOpen, onPrefetch, summary, globe, cost, rates, primary }: {
  waiting: Waiting | null
  nodes: Node[]
  scope: Node[]
  region: string | null
  onRegion: (code: string | null) => void
  onOpen?: (id: number) => void
  onPrefetch?: () => void
  summary: boolean
  /** Whether it stands here, with its countries: not where the page is one column, nor where no node says where it is. */
  globe: boolean
  cost: boolean
  rates: Rates
  primary: "CNY" | "USD"
}) {
  if (!summary && !globe) return <section data-no-globe="" className="h-24" />
  return (
    <section
      // A landmark, so the overview is found and skipped like the list below it.
      aria-label="概览"
      // Read by the realm, which sizes its graves for either (lib/realm.ts).
      data-no-globe={globe ? undefined : ""}
      data-frame={waiting ? undefined : "head"}
      style={{ minHeight: waiting?.size?.head }}
      className={cn(
        // Deeper under the realm (`tall-scene`), for its graveyard, whose graves
        // stand as large as this leaves room for beneath the text (lib/graves.ts):
        // more at 1024, where the stats wrap onto a second row and the head is
        // taller by as much, and least on a phone, where every pixel puts the
        // first card further down.
        "relative mx-auto grid w-full max-w-[82.5rem] items-center gap-x-10 px-4 pt-4 pb-6 sm:px-6 sm:pb-12 lg:pt-6 lg:pb-14 xl:gap-x-16",
        "[.tall-scene_&]:pb-16 [.tall-scene_&]:min-[30rem]:pb-20 [.tall-scene_&]:sm:pb-28 [.tall-scene_&]:lg:pb-36 [.tall-scene_&]:xl:pb-32",
        summary && globe && "lg:grid-cols-[minmax(0,1fr)_auto]",
        waiting && "max-lg:content-start",
      )}
    >
      {summary && (waiting
        ? <OverviewFrame size={waiting.size} failed={waiting.failed} cost={cost} rates={rates} />
        : <Overview nodes={nodes} cost={cost} rates={rates} primary={primary} onOpen={onOpen} onPrefetch={onPrefetch} />)}
      {globe && (waiting
        ? <RegionsFrame count={waiting.frame.regions} height={waiting.size?.chips} globe />
        : <Regions nodes={scope} selected={region} onPick={onRegion} />)}
    </section>
  )
})
