/**
 * How one block of a latency strip is drawn (CardPing.tsx), in two parts.
 *
 * The colour says how fast the line is outright: green under 100 ms, amber to
 * 250, red past it or for a timeout. A person reads those at a glance, and a
 * route that is slow all day should look slow.
 *
 * The depth says how this block compares with the line's own usual latency:
 * faint where it is the line's normal, deeper where it runs slower than that.
 * Colour alone left a line that sits at 105 ms amber end to end, with its slow
 * hours no different from the rest -- and "which hours were slowest" is what
 * the strip is for (issue #2). Slower counts only by a margin a person would
 * feel as well as by share: on a 1 ms line, 2 ms is twice the usual and still
 * nothing.
 *
 * A block far enough above the usual also moves up a colour, as a spike on a
 * fast line is worth seeing even while it stays under 100 ms.
 */
export const MID_MS = 100
export const SLOW_MS = 250

export type Tone = "none" | "ok" | "warn" | "hot" | "timeout"
/** 0 the line's normal, 1 somewhat slower than it, 2 clearly slower. */
export type Depth = 0 | 1 | 2

export function blockTier(v: number | null | undefined, typical: number | null): { tone: Tone; depth: Depth } {
  if (v === undefined) return { tone: "none", depth: 0 }
  if (v === null) return { tone: "timeout", depth: 2 }
  const over = typical ? v - typical : 0
  const share = typical ? v / typical : 1
  const depth: Depth = share >= 1.25 && over >= 12 ? 2 : share >= 1.1 && over >= 5 ? 1 : 0
  if (v >= SLOW_MS) return { tone: "hot", depth }
  if (v >= MID_MS) return share >= 1.5 && over >= 50 ? { tone: "hot", depth: 2 } : { tone: "warn", depth }
  return share >= 1.8 && over >= 30 ? { tone: "warn", depth: 2 } : { tone: "ok", depth }
}

// The three carriers, under the names a hub's probes usually carry.
const CARRIERS = [/电信|telecom|\bct\b|chinanet/i, /联通|unicom|\bcu\b/i, /移动|mobile|\bcm\b|cmcc/i]

/**
 * The probes to show: the operator's list by name, else the three carriers,
 * else the first three. A name picks the probe called exactly that, else the
 * first whose name contains it -- "电信" is 电信 itself beside 上海电信 -- and
 * a probe two names lead to is shown once.
 */
export function pickProbes(probes: Record<string, string>, wanted: string): [number, string][] {
  const all = Object.entries(probes).map(([id, name]) => [Number(id), name] as [number, string]).sort((a, b) => a[0] - b[0])
  const names = wanted.split(/[,，\n]/).map((s) => s.trim()).filter(Boolean)
  if (names.length) {
    const picked = new Map<number, string>()
    for (const n of names) {
      const hit = all.find(([, name]) => name === n) ?? all.find(([, name]) => name.includes(n))
      if (hit && !picked.has(hit[0])) picked.set(hit[0], hit[1])
    }
    return [...picked]
  }
  const carriers: [number, string][] = []
  for (const re of CARRIERS) {
    const hit = all.find(([id, name]) => re.test(name) && !carriers.some(([taken]) => taken === id))
    if (hit) carriers.push(hit)
  }
  return (carriers.length ? carriers : all).slice(0, 3)
}

/** The separators a probe's name is cut at. */
const BREAK = /[\s\-_·/|:：()（）]/
/** What each carrier is called in as little room as a CT or a CMCC takes. */
const BRIEF = ["电信", "联通", "移动"]
const LONG = /^[a-z]{5,}$/i
/** Whether every bracket opened is closed. */
const whole = (s: string) => (s.match(/[(（]/g)?.length ?? 0) === (s.match(/[)）]/g)?.length ?? 0)

/**
 * The names as short as they stay telling: under the table's figures there is
 * room for a couple of characters, and "北京电信", "北京联通" and "北京移动" cut to
 * width were "北京…" three times. Carriers that all differ go by the carrier;
 * the long English words by the Chinese, where the names are otherwise the same,
 * as SK Telecom is not 电信. Other names lose what they share at the front or
 * the back, up to a separator, or a place name in Han characters, which stand
 * with none, off the front. A cut that would leave half a bracket or half a
 * carrier's name is not made.
 */
export function shortNames(names: string[]): string[] {
  if (names.length < 2) return names
  const carriers = names.map((name) => CARRIERS.flatMap((re, i) => {
    const hit = re.exec(name)
    return hit ? [{ i, word: hit[0], from: hit.index, to: hit.index + hit[0].length }] : []
  }))
  if (carriers.every((found) => found.length === 1) && new Set(carriers.map(([c]) => c.i)).size === names.length) {
    const rest = new Set(names.map((name, k) => name.replace(carriers[k][0].word, "")))
    if (rest.size === 1 || !carriers.some(([c]) => LONG.test(c.word))) return carriers.map(([c]) => (LONG.test(c.word) ? BRIEF[c.i] : c.word))
  }
  const [first] = names
  let head = 0
  let tail = 0
  for (let i = 1; i <= first.length && names.every((n) => n.startsWith(first.slice(0, i))); i++) if (BREAK.test(first[i - 1])) head = i
  for (let i = 1; i <= first.length && names.every((n) => n.endsWith(first.slice(-i))); i++) if (BREAK.test(first[first.length - i])) tail = i
  if (!head) {
    let same = 0
    while (same < first.length && /\p{Script=Han}/u.test(first[same]) && names.every((n) => n[same] === first[same])) same++
    while (same >= 2 && names.some((n, k) => n.length - same < 2 || carriers[k].some((c) => c.from < same && same < c.to))) same--
    if (same >= 2) head = same
  }
  const cut = names.map((n) => n.slice(head, n.length - tail).trim())
  return cut.every((n) => n && whole(n)) ? cut : names
}

/**
 * The newest sample `last`, if it is recent enough to count as the current
 * reading: within two of the strip's blocks (`slot` seconds each) of `end`
 * (unix seconds), and five minutes in any case, so that a node that has gone
 * quiet reads as having no latency rather than its last answer.
 */
export function recent<T extends { ts: number }>(last: T | undefined, end: number, slot: number): T | undefined {
  return last && end - last.ts <= Math.max(300, 2 * slot) ? last : undefined
}
