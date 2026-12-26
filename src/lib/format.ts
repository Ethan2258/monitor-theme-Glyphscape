const UNITS = ["B", "KB", "MB", "GB", "TB", "PB"]

function unitOf(n: number, base = 1024): number {
  let i = 0
  for (let threshold = base; i < UNITS.length - 1 && n >= threshold; threshold *= base) i++
  return i
}

const trafficUnitBase = (base?: number) => base === 1000 ? 1000 : 1024

/**
 * The unit `n` is written in, and the figure. Three significant digits by
 * default; a pair sharing a unit has two decimals, through pair() below.
 *
 * The unit is picked by the count, then moved up one where the rounded figure
 * reaches the next: 999,999,999 bytes counted in 1000s is "1.00 GB", not
 * "1000 MB", and 1023.9 KB is "1.00 MB".
 */
function scaled(n: number, base: number, digits?: number): { i: number; figure: string } {
  const at = (i: number) => {
    const v = n / base ** i
    return v.toFixed(i === 0 ? 0 : (digits ?? (v >= 100 ? 0 : v >= 10 ? 1 : 2)))
  }
  let i = unitOf(n, base)
  let figure = at(i)
  if (Number(figure) >= base && i < UNITS.length - 1) figure = at(++i)
  return { i, figure }
}

function formatBytes(n: number, base: number, digits?: number): string {
  if (!Number.isFinite(n) || n < 1) return "0 B"
  const { i, figure } = scaled(n, base, digits)
  return `${figure} ${UNITS[i]}`
}

/**
 * 1024-based, as VPS dashboards and `df` report bytes, but labelled MB/GB the way
 * `df -h` and hosting plans write them: no plan is sold as "1000 GiB", and the two
 * extra letters push the memory and traffic lines past their column.
 */
export function bytes(n: number, digits?: number): string {
  return formatBytes(n, 1024, digits)
}

/**
 * Traffic in the base its provider counts in (`traffic_base`): 1000 where 1 GB
 * is sold as 1000 MB. Older hubs omit the base and use 1024.
 */
export function trafficBytes(n: number, base?: number): string {
  return formatBytes(n, trafficUnitBase(base))
}

/**
 * What something holds, said as short as it can be: a plan is sold as "500 GB",
 * not "500.00 GB". For a card's narrow column; at most seven characters.
 */
export function size(n: number, base?: number): string {
  return formatBytes(n, trafficUnitBase(base)).replace(/(\.\d*?)0+ /, (_, kept: string) => (kept === "." ? " " : `${kept} `))
}

/**
 * A "used / total" pair. Sharing a unit means writing it once, and those four
 * characters are what allow the two decimals in half a phone's width. A pair
 * spanning two units formats each side separately.
 */
export function pair(used: number, total: number, base?: number): string {
  const radix = trafficUnitBase(base)
  if (used >= 1 && total >= 1 && Number.isFinite(used) && Number.isFinite(total)) {
    // The units each side would be written in alone, after rounding.
    const { i } = scaled(total, radix)
    if (scaled(used, radix).i === i) {
      const f = (n: number) => (n / radix ** i).toFixed(i === 0 ? 0 : 2)
      return `${f(used)} / ${f(total)} ${UNITS[i]}`
    }
  }
  return `${formatBytes(used, radix)} / ${formatBytes(total, radix)}`
}

/**
 * Axis ticks. Whole units are too coarse for a narrow band -- a disk at 3.2 GB
 * would draw 3 GB, 2 GB, 2 GB, 811 MB, 0 B, repeating a label -- so ticks under
 * three digits keep one decimal. Above that the next tick is a whole unit away
 * and the label must stay within the axis.
 */
export function axisBytes(v: number): string {
  if (!v || v < 0) return "0 B"
  return bytes(v, v / 1024 ** unitOf(v) >= 100 ? 0 : 1).replace(".0 ", " ")
}

export function rate(n: number): string {
  return `${bytes(n, 1)}/s`
}

/** Not capped: a plan used past its quota reads as 209%, not 100%. */
export function percent(used: number, total: number): number {
  return total > 0 ? (used / total) * 100 : 0
}

/**
 * A percentage with its unit set apart, "63.0 %" beside "120 ms" and "6 GB":
 * a no-break space keeps the sign from wrapping onto a line of its own.
 */
export function pct(figure: string | number): string {
  return `${figure}\u00a0%`
}

/** How full, as every meter writes it: one decimal under ten, and no further than ">999 %", past which a card's column ends. */
export const share = (p: number) => pct(p >= 999.5 ? ">999" : p.toFixed(p < 9.95 ? 1 : 0))

/** The load averages, each at most four characters wide: with two decimals throughout, a busy machine's third was cut off. */
export const loads = (averages: readonly number[]) =>
  averages.map((n) => n.toFixed(n < 9.995 ? 2 : n < 99.95 ? 1 : 0)).join(" ")

export function uptime(seconds: number): string {
  if (!seconds) return "—"
  if (seconds < 60) return "不到 1 分"
  const d = Math.floor(seconds / 86400)
  const h = Math.floor((seconds % 86400) / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  return d > 0 ? `${d} 天 ${h} 小时` : h > 0 ? `${h} 小时 ${m} 分` : `${m} 分`
}

/** The same in one unit, whole days once there are any: what a badge has room for. */
export const briefly = (seconds: number) =>
  seconds >= 86400 ? `${Math.floor(seconds / 86400)} 天` : seconds >= 3600 ? `${Math.floor(seconds / 3600)} 小时` : uptime(seconds)

/**
 * Whole days until a date, negative once it has passed: the calendar days
 * between today and it, here. Counted in hours, a night that loses or gains an
 * hour to daylight saving put the count one out on either side of it.
 */
export function daysUntil(date?: string | null, now = Date.now()): number | null {
  if (!date) return null
  const target = new Date(`${date}T00:00:00`)
  if (Number.isNaN(target.getTime())) return null
  const today = new Date(now)
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())
  return Math.round((day(target) - day(today)) / 86400000)
}

/**
 * No expiry and no traffic cap are both rendered as the absence of a ceiling.
 * U+221E rather than the emoji, which arrives as a coloured tile from whatever
 * font the visitor has; this inherits the text colour and size.
 */
export const FOREVER = "不限"

const MONEY = new Map<string, Intl.NumberFormat>()

/**
 * A price as zh-CN writes it: ¥12.00, US$12.00, HK$12.00, JP¥1,200, and the code
 * ahead of the amount where the locale has no symbol, as in SGD 12.00. The
 * locale is fixed so the figure does not vary with the browser's language, and
 * so JPY reads JP¥, apart from CNY. Fractions stop at two places, the precision
 * the price is entered in, not at the currency's minor unit: rounding to whole
 * yen would show a price of 0.4 as JP¥0. A formatter costs about 100 µs to
 * build, hence one per currency.
 */
export function money(amount: number, currency: string): string {
  try {
    let format = MONEY.get(currency)
    if (!format) {
      format = new Intl.NumberFormat("zh-CN", { style: "currency", currency, maximumFractionDigits: 2 })
      MONEY.set(currency, format)
    }
    return format.format(amount)
  } catch {
    // Intl throws on anything but three letters, which hubs before 1.3.1 stored
    // unchecked when written through the API.
    return `${currency} ${amount.toFixed(2)}`.trim()
  }
}

/**
 * A price for a card's row, the exact one in its hint. Without cents where there
 * are none, and from a thousand up, where they push the billing cycle off the
 * end; and from a hundred up in one converted at the day's rate, whose cents are
 * not to be had anyway.
 */
export function price(amount: number, currency: string, converted = false): string {
  const whole = Number.isInteger(amount) || amount >= (converted ? 100 : 1000)
  return `${converted ? "≈" : ""}${money(whole ? Math.round(amount) : amount, currency).replace(whole ? /\.00$/ : "", "")}`
}

// Hub 1.3.0 and earlier store only these names; later hubs store any other
// length as `<n>m`.
const NAMED_CYCLES: Record<string, number> = { monthly: 1, quarterly: 3, semiannual: 6, yearly: 12, biennial: 24, triennial: 36 }
const CYCLE_WORDS: Record<number, string> = { 1: "月付", 3: "季付", 6: "半年付", 12: "年付" }

/** How a billing cycle reads: 月付, 5 年付, 18 个月付, 一次性. */
export function cycle(billing: string): string {
  if (billing === "once") return "一次性"
  const months = NAMED_CYCLES[billing] ?? Number(/^(\d+)m$/.exec(billing)?.[1])
  if (!months) return billing
  return CYCLE_WORDS[months] ?? (months % 12 ? `${months} 个月付` : `${months / 12} 年付`)
}

// Built once: a clock is printed for every tick and every hovered bucket, and an
// Intl formatter constructed per call was once the largest single cost on the
// detail page -- 348 ms of a 1531 ms click-to-chart. The zone resolves once, which only an OS timezone change under
// an open tab would notice.
//
// They take epoch milliseconds, as Date does. The hub answers in seconds, which
// the charts convert as the rows arrive.
const HHMM = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit" })

const MDHHMM = new Intl.DateTimeFormat("zh-CN", {
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
})

const MMDD = new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit" })

/**
 * Axis ticks for a window `hours` wide. Beyond a day a bare "14:00" recurs each
 * midnight and the axis no longer indicates which day it refers to.
 */
export function clockFor(hours: number): (ms: number) => string {
  return hours <= 24 ? HHMM.format : MDHHMM.format
}

/**
 * The label format for an axis carrying `ticks` over a window `hours` wide: the
 * date alone once every tick is a local midnight, where "00:00" beside each
 * would say nothing, and `clockFor` otherwise. Decided by the ticks rather than
 * the window, so a month dragged down to one day by the brush gets its times
 * back.
 */
export function tickClock(ticks: number[], hours: number): (ms: number) => string {
  const midnight = (t: number) => new Date(t).getHours() === 0 && new Date(t).getMinutes() === 0
  return ticks.length > 0 && ticks.every(midnight) ? MMDD.format : clockFor(hours)
}

// Round chart windows, in hours: up to a week they are drawn from minute rows,
// past it from the hub's hourly tier.
const WINDOWS = [1, 6, 24, 168, 720, 2160]

/**
 * The chart windows offered for a hub keeping `days` of history, which `/api/me`
 * reports as `history_days`: the round windows shorter than it, then the whole
 * of it. A window past it would be narrowed by the hub without saying so, and
 * drawn under a label claiming more than it holds. A round window the whole
 * exceeds by less than a quarter is left out, as it would sit beside a tab of
 * nearly the same width: 30 and 31 days, 90 and 92.
 */
export function windows(days: number): { hours: number; label: string }[] {
  const whole = Math.max(1, Math.floor(days)) * 24
  return [...WINDOWS.filter((h) => h * 1.25 <= whole), whole].map((hours) => ({
    hours,
    label: hours < 24 ? `${hours} 小时` : hours === 8760 ? "1 年" : `${hours / 24} 天`,
  }))
}

/**
 * Distro and CPU names as vendors write them carry mostly redundant text: a
 * codename in brackets, "GNU/Linux", "(R)", a core count already printed
 * separately. Stripping it is what makes the line fit.
 */
export function osName(name: string): string {
  return name.replace("GNU/Linux ", "").replace(/\s*\([^)]*\)\s*$/, "")
}

export function cpuName(name: string): string {
  return name
    .replace(/\((R|TM|r|tm)\)/g, "")
    .replace(/\s+(CPU|Processor)\b/g, "")
    .replace(/\s+\d+-Core\b/g, "")
    .replace(/\s+/g, " ")
    .trim()
}

// Ticks on round clock values across `[from, to]`, in epoch milliseconds.
//
// "Nice numbers" on the raw value would put ticks on a timestamp at 05:14 and
// 10:22 where a chart requires 06:00 and 12:00. The axis is therefore given the
// list explicitly: the smallest step from the ladder keeping the count under
// `count`, phased on local midnight so a daily tick lands on the day even in a
// zone offset by 30 or 45 minutes. Past what two weeks can cover, on the first of
// a month: months differ in length, so no fixed step lands on one.
const TICK_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 180, 360, 720, 1440, 2880, 10080, 20160].map((m) => m * 60_000)
const TICK_MONTHS = [1, 2, 3, 6, 12]

export function timeTicks(from: number, to: number, count = 8): number[] {
  const step = TICK_STEPS.find((s) => (to - from) / s <= count)
  if (step === undefined) return monthTicks(from, to, count)
  const zone = new Date(from).getTimezoneOffset() * 60_000
  const ticks: number[] = []
  for (let t = Math.ceil((from - zone) / step) * step + zone; t <= to; t += step) {
    // Past a daylight-saving change a step of days lands an hour off midnight,
    // so each such tick is set back on the nearest one.
    const tick = step < 86_400_000 ? t : new Date(t + 43_200_000).setHours(0, 0, 0, 0)
    if (tick <= to) ticks.push(tick)
  }
  return ticks
}

// The first of every `every`th month within `[from, to]`, on months divisible
// by `every` so a quarterly axis reads January, April, July.
function monthTicks(from: number, to: number, count: number): number[] {
  const start = new Date(from)
  const every = TICK_MONTHS.find((k) => (to - from) / (k * 30 * 86_400_000) <= count) ?? 12
  let month = start.getFullYear() * 12 + start.getMonth()
  if (new Date(start.getFullYear(), start.getMonth(), 1).getTime() < from) month++
  const ticks: number[] = []
  for (month = Math.ceil(month / every) * every; ; month += every) {
    const t = new Date(Math.floor(month / 12), month % 12, 1).getTime()
    if (t > to) return ticks
    ticks.push(t)
  }
}

/**
 * A zero-anchored axis top for a utilisation percentage, which has no capacity
 * to measure against.
 *
 * Derived from the gridline rather than the reverse -- the smallest round step
 * whose fourth multiple clears the data. Chosen the other way, the top is round
 * while the four gridlines beneath it are not: a ceiling of 75% draws lines at
 * 18.75 and 56.25.
 *
 * `floor` keeps an idle machine looking idle: tracked exactly, a host that never
 * exceeds 0.4% CPU would get an axis of 0-0.4 and render every scheduler blip as
 * a peak.
 */
export function axisTop(max: number, floor: number, cap: number): number {
  const target = Math.min(cap, Math.max(max, floor)) / 4
  const scale = 10 ** Math.floor(Math.log10(target))
  return Math.min(cap, LADDER.find((m) => m * scale >= target)! * scale * 4)
}

/** Round multipliers spanning a decade, so `axisTop` always finds one. */
const LADDER = [1, 1.5, 2, 2.5, 3, 4, 5, 7.5, 10]

/**
 * The gridlines for a zero-anchored axis: the top and the three quarters beneath
 * it.
 *
 * Specified explicitly rather than as "nice" decimal values, which for a top of
 * 30 MiB are 7.6, 15.3, 22.9, 30: neither quarters nor round in the unit they
 * are printed in.
 */
export function quarters(top: number): number[] {
  return [0, 0.25, 0.5, 0.75, 1].map((f) => top * f)
}

/**
 * `rows` with an empty row in each gap over twice their usual spacing, where a
 * chart breaks its line rather than drawing a straight one across a stretch with
 * no samples -- a day offline would read as a day of steady load. The usual
 * spacing is the median gap rather than the hub's bucket: an agent reporting
 * every few minutes leaves a row only every few buckets.
 */
export function withGaps<T extends { ts: number }>(rows: T[]): (T | { ts: number })[] {
  const gaps = rows.slice(1).map((r, i) => r.ts - rows[i].ts).sort((a, b) => a - b)
  // The lower median: of two gaps, the shorter is the spacing and the longer
  // the one in question.
  const usual = gaps[(gaps.length - 1) >> 1]
  return rows.flatMap((r, i) =>
    i > 0 && r.ts - rows[i - 1].ts > 2 * usual ? [{ ts: (r.ts + rows[i - 1].ts) / 2 }, r] : [r],
  )
}

/**
 * The rungs of a logarithmic byte axis: 1, 10 and 100 of each binary unit, so
 * every gridline prints as a round label -- 100 B, 1 KB, 10 KB, 100 KB, 1 MB.
 * Adjacent rungs are 10 apart, or 10.24 across a unit, which draws as even.
 */
const rung = (i: number) => 1024 ** Math.floor(i / 3) * 10 ** (i % 3)

/**
 * The lowest rung of a rate axis, 100 B/s, and the lowest its top may be, 10 KB/s.
 * An agent's own reports run between them, 0.2 to 0.7 KB/s each way across nine
 * nodes over a week: a node doing nothing else is drawn, and drawn as idle.
 */
const [FLOOR, LEAST_TOP] = [2, 4]

/**
 * A logarithmic axis for transfer rates, from a step below `low` to the rung at
 * or above `high`.
 *
 * At most six labels, counted down from the top, which is the one that says how
 * far the axis reaches; wider spans take every other rung.
 */
export function rateAxis(low: number, high: number): { domain: [number, number]; ticks: number[] } {
  const [bottom, top] = rateRungs(low, high)
  return { domain: [rung(bottom), rung(top)], ticks: rungTicks(bottom, top) }
}

/**
 * The rungs `rateAxis` spans: the last but one at or below `low`, and the one at
 * or above `high`. A whole step below the slowest, or `mirrored` drew that one
 * close to the middle, and every line jumped as it crossed a rung: the first is
 * 1 KB/s, about which an idle node's minutes wander.
 */
function rateRungs(low: number, high: number): [number, number] {
  let bottom = FLOOR
  while (rung(bottom + 2) <= Math.min(low, high)) bottom++
  let top = Math.max(bottom + 1, LEAST_TOP)
  while (rung(top) < high) top++
  return [bottom, top]
}

/** Every rung from `top` down to `bottom`, or every other one past six, counted from the top. */
function rungTicks(bottom: number, top: number): number[] {
  const step = Math.ceil((top - bottom) / 5)
  const ticks: number[] = []
  for (let i = top; i >= bottom; i -= step) ticks.unshift(rung(i))
  return ticks
}

/**
 * `rateAxis` with its top brought down to twice or five times the rung below
 * it where that still clears `high` with a tenth to spare. Rounded up to the
 * next rung, a burst of 10.6 MB/s got an axis to 100 MB/s, which left the top
 * decade of the panel empty and drew the burst at four fifths of the height.
 *
 * The gridlines stay on the rungs, so every label is still 1, 10 or 100 of a
 * unit. A top of five times a rung is labelled too, seven tenths of a decade
 * above the rung beneath, so the axis still says how far it reaches; a top of
 * twice one is not, as it would sit three tenths of a decade from the rung's
 * label, which is near the top anyway. An axis of a single decade keeps all of
 * it, as does one no higher than `LEAST_TOP`, or an idle line's noise would
 * fill the panel.
 */
export function snugRateAxis(low: number, high: number): { domain: [number, number]; ticks: number[] } {
  const [bottom, top] = rateRungs(low, high)
  const below = rung(top - 1)
  const times = top > Math.max(bottom + 1, LEAST_TOP) ? [2, 5].find((k) => below * k >= high * 1.1) : undefined
  if (times === undefined) return rateAxis(low, high)
  const ticks = rungTicks(bottom, top - 1)
  return { domain: [rung(bottom), below * times], ticks: times === 5 && !narrowScreen() ? [...ticks, below * 5] : ticks }
}

/**
 * A rate axis folded about zero: what goes out above the middle, what comes in
 * below it. On one side two lines of much the same rate, each with its band of
 * peaks, drew over each other for the length of the panel.
 *
 * A logarithm has no zero, and folded about its lowest rung the middle held
 * every rate up to there: on four nodes of nine, both lines, one over the other.
 * So one is added to the rate, counted in that rung: decades well above it, and
 * near the middle even steps down to nothing at all.
 *
 * At most three gridlines a side, as each has half the panel's height. Counted
 * from the outermost, which is the one that says how far the axis reaches; one
 * within a sixth of the way, 10 px, would run into the middle's label.
 */
export function mirrored({ domain: [lowest, top], ticks }: { domain: [number, number] | number[]; ticks: number[] }) {
  const decades = (v: number) => Math.log10(1 + Math.max(0, v) / lowest)
  const reach = decades(top)
  const clear = ticks.map(decades).filter((d) => d >= reach / 6)
  const every = Math.ceil(clear.length / 3)
  const kept = clear.filter((_, i) => (clear.length - 1 - i) % every === 0)
  return {
    domain: [-reach, reach] as [number, number],
    ticks: [...kept.map((d) => -d).reverse(), 0, ...kept],
    up: decades,
    down: (v: number) => 0 - decades(v),
    /** The rate a gridline stands for, on either side: whole again after the logarithm. */
    rate: (tick: number) => Math.round(lowest * (10 ** Math.abs(tick) - 1)),
  }
}

/**
 * Hampel filter (Hampel 1974; MATLAB ships it as `hampel`). A sample more than
 * `sigmas` robust deviations from the median of its window is replaced by that
 * median, while everything else passes through unchanged, which is what
 * separates it from a rolling median or a moving average: a period that is
 * genuinely slow keeps its height, since its own neighbours are slow too.
 *
 * 1.4826 rescales the median absolute deviation to a standard deviation for
 * normally distributed data; 3 sigma is the conventional cut.
 *
 * The deviation is floored at one millisecond, the resolution round trips are
 * stored in. Unfloored, a window whose samples mostly repeat one value -- which
 * is what a steady route looks like at that resolution -- has a deviation of
 * exactly 0, and the test then either rejects nothing or rejects every sample
 * that is not the median, depending on which way the comparison is written. Both
 * fail on the very chart this exists for: a flat line with one 2 s bucket in it.
 * The floor puts the cut at 4.5 ms for a line that does not move.
 *
 * A null is a timeout rather than a high reading, so it is neither replaced nor
 * counted towards what its neighbours are compared against.
 */
export function despike(values: (number | null)[], window = 7, sigmas = 3): (number | null)[] {
  const half = window >> 1
  // ponytail: the window is re-collected per sample. A day of one probe is 1,438
  // of them; a rolling structure would only pay off on a far longer window.
  return values.map((v, i) => {
    if (v === null) return v
    const near = values.slice(Math.max(0, i - half), i + half + 1).filter((n) => n !== null)
    const mid = median(near)
    const mad = Math.max(median(near.map((n) => Math.abs(n - mid))), 1)
    return Math.abs(v - mid) > sigmas * 1.4826 * mad ? mid : v
  })
}

/**
 * A rolling median over `window` points: the trend through a series that swings
 * from sample to sample, which a filter for single spikes leaves untouched. A
 * median rather than a mean: when a route changed, from 210 ms to 108, the mean
 * sloped from one to the other for a quarter of an hour, through values the line
 * never had. The median jumps when the line did.
 */
export function rollingMedian(values: (number | null)[], window: number): (number | null)[] {
  const half = window >> 1
  return values.map((v, i) => {
    if (v === null) return v
    const near = values.slice(Math.max(0, i - half), i + half + 1).filter((n) => n !== null)
    return median(near)
  })
}

// A phone's chart is short enough that the extra tick five times a rung sits on
// the rung beneath it. Read at call time; the node tests run without a window.
const narrowScreen = () => typeof matchMedia === "function" && matchMedia("(max-width: 39.9375rem)").matches

/** The middle of a sorted copy, the mean of the middle pair for an even count. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const half = sorted.length >> 1
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2
}

/** A renewal `days` away, in words. */
export const expiryText = (days: number) => (days < 0 ? `已过期 ${-days} 天` : days === 0 ? "今天到期" : `${days} 天后到期`)

/** The colour of a renewal `days` away: red once past, amber within a week of it, none before. */
export const expiryTone = (days: number | null) => (days === null || days > 7 ? "" : days < 0 ? "text-hot" : "text-warn")

/**
 * Seconds since the node last reported, as the hub counts them: subtracted on
 * the visitor's clock, a browser eight hours fast would show a node that
 * dropped a minute ago as offline for eight hours. The browser's clock serves
 * only a hub from before `last_seen_ago`.
 */
export function sinceSeen(node: { last_seen: number; last_seen_ago?: number | null }): number {
  if (node.last_seen_ago !== undefined) return node.last_seen_ago ?? 0
  return node.last_seen ? Date.now() / 1000 - node.last_seen : 0
}
