import { useContext, type ReactNode } from "react"

import { PingConfig, PingSummaryFrame } from "@/components/CardPing"
import { Meter } from "@/components/Meter"
import { cn } from "@/lib/utils"

// What a node's page is laid out by, and the page before there is a node, or the
// file that draws it (NodeDetail.tsx): all of it that is known ahead, and blanks
// for what is not.

export const GAUGES = "grid gap-x-6 gap-y-4 grid-cols-2 md:grid-cols-4 md:gap-x-10"
export const TODAY = "flex flex-wrap gap-x-10 max-md:[&>*]:w-full md:[&_dt]:w-auto"
export const PANELS = "grid gap-x-10 gap-y-7 lg:grid-cols-2"
export const TABS = [
  { key: "resources", label: "资源" },
  { key: "latency", label: "网络延迟" },
] as const

export function Fact({ label, value }: { label: string; value?: ReactNode }) {
  if (value === null || value === undefined || value === "") return null
  return (
    <div className="flex min-w-0 items-baseline gap-4 py-1.5">
      <dt className="w-20 shrink-0 text-xs text-muted-foreground">{label}</dt>
      <dd className="tnum min-w-0 text-[13px] break-words">{value}</dd>
    </div>
  )
}

// The latency chart's height: tall enough to read on a laptop and to keep the
// probe chips beneath it within a 900 px window, and bounded on a tall screen.
// Fixed rather than measured from where the chart starts, which left it 288 px
// high at 1440 x 900 and pushed the chips below the fold.
export const LATENCY_HEIGHT = "h-[clamp(18rem,45svh,28rem)]"

/** A chart as tall as `className` says before there is a line on it: its grid, where the chart draws it (Plot.tsx). */
function PlotFrame({ className }: { className: string }) {
  return (
    <div className={cn("relative", className)}>
      <div className="rules absolute top-[3.5px] right-4 bottom-[29.5px] left-13 sm:left-17" />
    </div>
  )
}

/** The resource panels likewise, under their names: a strip, two rows of two, and one across both columns. */
export function PanelsFrame() {
  return (
    <div className={PANELS} aria-busy>
      {["在线率", "CPU", "内存", "网络", "硬盘", "连接与进程"].map((name, i) => (
        <div key={name} className={i % 5 ? undefined : "lg:col-span-2"}>
          <div className="mb-2 flex h-5 items-center text-xs font-medium">{name}</div>
          {i ? <PlotFrame className="h-40" /> : <div className="blank mr-4 ml-13 h-6 sm:ml-17" />}
        </div>
      ))}
    </div>
  )
}

/** And the latency chart, with a row of chips, so that the chart lands in the space it held. */
export function LatencyFrame() {
  return (
    <div className="space-y-3" aria-busy>
      <PlotFrame className={LATENCY_HEIGHT} />
      <div className="blank mx-auto h-9 w-64 max-w-full rounded-full! sm:h-7 touch:h-9" />
    </div>
  )
}

/** The row over the charts likewise: over how long, and on a phone what else there is beneath it. */
const RANGES = "flex min-h-9 items-center sm:min-h-6 touch:min-h-9"

export function DetailFrame({ tab }: { tab: (typeof TABS)[number]["key"] }) {
  const { show, rows } = useContext(PingConfig)
  const blank = (width: string) => <span className={cn("wait blank inline-block h-[0.72em] max-w-full", width)} />
  return (
    <div className="space-y-4" aria-hidden>
      <div className="space-y-3">
        <div className={GAUGES}>
          {["CPU", "内存", "硬盘", "流量"].map((name) => <Meter key={name} label={name} pct={null} empty={blank("w-8")} foot={blank("w-28")} />)}
        </div>
        <dl className={TODAY}>
          <Fact label="今日流量" value={blank("w-32")} />
          {show && rows > 0 && <Fact label="延迟" value={<PingSummaryFrame />} />}
        </dl>
      </div>
      <div className="space-y-3 border-t pt-3">
        <div className="flex gap-5 border-b text-sm text-muted-foreground">
          {TABS.map(({ key, label }) => <span key={key} className="-mb-px flex min-h-9 items-center px-0.5 sm:min-h-8">{label}</span>)}
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          <div className={cn(RANGES, "w-full sm:w-auto")}>{blank("w-80")}</div>
          {tab === "latency" && <div className={RANGES}>{blank("w-14")}</div>}
        </div>
      </div>
      {tab === "latency" ? <LatencyFrame /> : <PanelsFrame />}
    </div>
  )
}
