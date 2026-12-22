import { useEffect, useState } from "react"

import type { Rates } from "@/lib/cost"

/**
 * Exchange rates for the renminbi and dollar totals, fetched in the visitor's
 * browser from free public sources that publish once a day. All are asked and
 * the newest day wins; the answer is kept in this browser until a newer day's
 * rates can be out, so a page that is reloaded does not ask again.
 *
 * Sources publishing daily is what "live" means here: they follow the market's
 * close, not its every tick. An operator who would rather the page made no
 * request to a third party switches `live_rates` off and gets the table below.
 */
const SOURCES: { url: string; read: (body: unknown) => { date: string; perCny: Record<string, number> } }[] = [
  {
    // fawazahmed0/exchange-api from its Cloudflare mirror, first: it is served
    // uncached, where jsDelivr may hand out a copy a day or two old.
    url: "https://latest.currency-api.pages.dev/v1/currencies/cny.min.json",
    read: (b) => { const j = b as { date: string; cny: Record<string, number> }; return { date: j.date, perCny: j.cny } },
  },
  {
    // The same data through jsDelivr, for where the mirror cannot be reached.
    url: "https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/cny.min.json",
    read: (b) => { const j = b as { date: string; cny: Record<string, number> }; return { date: j.date, perCny: j.cny } },
  },
  {
    // Frankfurter: the European Central Bank's reference rates, ~30 currencies.
    url: "https://api.frankfurter.dev/v1/latest?base=CNY",
    read: (b) => { const j = b as { date: string; rates: Record<string, number> }; return { date: j.date, perCny: j.rates } },
  },
]

/**
 * Renminbi per unit, as published on 11 November 2026. Used until a source
 * answers, and for good if none does; the page then says the totals are by
 * reference rates.
 */
const BUILT_IN: Rates = {
  date: "2026-11-11",
  live: false,
  cny: {
    USD: 6.674, EUR: 7.45, HKD: 0.8507, JPY: 0.04203, GBP: 8.909, SGD: 5.207, KRW: 0.005005, AUD: 4.59,
    CAD: 4.699, TWD: 0.2033, MYR: 1.638, THB: 0.1986, RUB: 0.08021, INR: 0.07124, CHF: 8.079, NZD: 3.744,
    VND: 0.0002604, PHP: 0.1057, IDR: 0.0003677, TRY: 0.1329, AED: 1.817, BRL: 1.195, SEK: 0.6759,
    NOK: 0.7024, PLN: 1.695, ZAR: 0.4042, MXN: 0.3591,
  },
}

const KEY = "inkpond:rates"
/** How often an open page looks whether a newer day's rates are out. */
const CHECK = 3600_000
/** At most this long between asking the sources, whatever the cache says. */
const FRESH = 6 * 3600_000

/** The day before `date`, both as the sources write a date: 2026-11-13. */
const dayBefore = (date: string) => new Date(new Date(`${date}T12:00:00`).getTime() - 86400_000).toLocaleDateString("sv-SE")

function cached(): (Rates & { at: number }) | null {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null")
    return saved && typeof saved.at === "number" && saved.cny?.USD > 0 ? saved : null
  } catch {
    return null
  }
}

/**
 * Whether the rates kept are still the newest there could be. The sources
 * publish a day's rates some hours into the next, so rates dated yesterday
 * are current; older ones, or ones fetched on an earlier day, are asked for
 * again. And never kept longer than six hours either way.
 *
 * Nor asked for twice in an hour, whatever their date: over a weekend, with
 * only the ECB in reach, Friday's are the newest there are, and every return to
 * the tab asked all three sources again.
 */
export function current(saved: Rates & { at: number }, now = Date.now()): boolean {
  const age = now - saved.at
  if (age < 0) return false
  // A minute under the hour: the hourly look comes round a moment before the
  // answer it is to replace is an hour old.
  if (age < CHECK - 60_000) return true
  const day = (at: number) => new Date(at).toLocaleDateString("sv-SE")
  return age < FRESH && day(saved.at) === day(now) && saved.date >= dayBefore(day(now))
}

async function ask(source: (typeof SOURCES)[number]): Promise<Rates> {
  const res = await fetch(source.url, { signal: AbortSignal.timeout(8000), credentials: "omit", cache: "no-store" })
  if (!res.ok) throw new Error(String(res.status))
  const { date, perCny } = source.read(await res.json())
  // The sources give units of each currency per renminbi; turned round.
  const cny: Record<string, number> = {}
  for (const [code, per] of Object.entries(perCny)) {
    if (typeof per === "number" && per > 0 && /^[a-z]{3}$/i.test(code)) cny[code.toUpperCase()] = 1 / per
  }
  if (!(cny.USD > 0)) throw new Error("no USD")
  return { cny, date: String(date).slice(0, 10), live: true }
}

/** How long the sources are left alone once none could be reached: behind some
 * networks none ever can, and every return to the tab asked all three again. */
const RETRY = 10 * 60_000
let failedAt = -Infinity

/**
 * Every source at once, and the newest day any of them has. A CDN may hand out
 * a copy a day or two old, and one source may lag another; asking all of them
 * and keeping the latest is what makes the page move on to each new day.
 *
 * With none in reach they are left alone for `RETRY`.
 */
export async function fetchRates(now = Date.now()): Promise<Rates | null> {
  if (now >= failedAt && now - failedAt < RETRY) return null
  const answers = await Promise.allSettled(SOURCES.map(ask))
  const rates = mergeRates(answers.flatMap((a) => (a.status === "fulfilled" ? [a.value] : [])))
  if (!rates) failedAt = now
  return rates
}

/**
 * The rates to store after a check: the answers, then what was stored from an
 * earlier check where it is newer or the answers lack it. Live rates only:
 * the built-in table stored with them took their date, and then won over a
 * genuine rate from a source a day behind -- ECB's answer stored on the 13th
 * carried the table's TWD, which beat the mirror's own TWD of the 12th.
 */
export function keepRates(next: Rates, saved: Rates | null): Rates {
  return mergeRates(saved ? [next, saved] : [next]) ?? next
}

/** Live rates to count with: the built-in table fills what no source had. */
export function withBuiltIn(live: Rates): Rates {
  return { ...live, cny: { ...BUILT_IN.cny, ...live.cny } }
}

/**
 * Sets of rates as one: each currency at the newest rate any of them has for
 * it, dated by the newest. On a tie the earlier set wins, the
 * first source, which carries the most currencies. Taking the newest set whole
 * dropped every currency only the others had: with the mirror blocked, as it
 * often is in mainland China, the ECB's 30 alone won, and nodes priced in TWD,
 * RUB, VND or AED left the totals as "无汇率".
 */
export function mergeRates(sets: Rates[]): Rates | null {
  if (!sets.length) return null
  const order = sets.map((r, i) => ({ r, i })).sort((a, b) => a.r.date.localeCompare(b.r.date) || b.i - a.i)
  const cny: Record<string, number> = {}
  for (const { r } of order) Object.assign(cny, r.cny)
  return { cny, date: order[order.length - 1].r.date, live: true }
}

/** Whether two sets of rates are the same day's, from the same kind of source, for the same currencies at the same values. */
export function sameRates(a: Rates, b: Rates): boolean {
  if (a.live !== b.live || a.date !== b.date) return false
  const keys = Object.keys(a.cny)
  return keys.length === Object.keys(b.cny).length && keys.every((k) => a.cny[k] === b.cny[k])
}

/**
 * The rates to count with: built in at first, then the newest this browser can
 * get. A page left open moves on by itself: it looks every hour, and again
 * when it comes back into view, whether a newer day's rates are out.
 *
 * `live` is null until the operator's settings are known: nothing is asked of
 * the sources before then, or a first visit to a site with live rates turned
 * off still called three third-party hosts.
 */
export function useRates(live: boolean | null): Rates {
  const [rates, setRates] = useState<Rates>(() => {
    const saved = live !== false && cached()
    return saved ? withBuiltIn(saved) : BUILT_IN
  })
  useEffect(() => {
    // The same day's rates again, read back from storage on every check, keep
    // the object in hand: every card and the overview take it, and a new one
    // each time the tab came back into view redrew them all for nothing. The
    // currencies are compared too: a later check the same day can bring a
    // fuller set from the second source than the first check had.
    const adopt = (next: Rates) => setRates((prev) => (sameRates(prev, next) ? prev : next))
    if (live === null) return
    if (!live) {
      // oxlint-disable-next-line react/set-state-in-effect
      setRates(BUILT_IN)
      return
    }
    let active = true
    let asking = false
    const refresh = async () => {
      const saved = cached()
      if (saved && current(saved)) {
        if (active) adopt(withBuiltIn(saved))
        return
      }
      if (asking) return
      asking = true
      const next = await fetchRates()
      asking = false
      if (!active || !next) return
      // What was kept fills in what the answers lack, and wins where it is newer.
      const keep = { ...keepRates(next, saved), at: Date.now() }
      adopt(withBuiltIn(keep))
      try {
        localStorage.setItem(KEY, JSON.stringify(keep))
      } catch {
        // Then it is asked for again on the next visit.
      }
    }
    const onVisible = () => {
      if (!document.hidden) void refresh()
    }
    void refresh()
    // Hourly while in view; a hidden tab asks again when it comes back.
    const timer = setInterval(onVisible, CHECK)
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      active = false
      clearInterval(timer)
      document.removeEventListener("visibilitychange", onVisible)
    }
  }, [live])
  return rates
}
