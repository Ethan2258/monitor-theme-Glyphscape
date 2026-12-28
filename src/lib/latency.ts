/**
 * How one block of a latency strip, and the figure beside it, is coloured
 * (CardPing.tsx): against what the line itself does when it is clear. Green is
 * about that, amber clearly slower, red far slower, or a timeout.
 *
 * How fast the line is outright is what its figure says. The colours said that
 * too once -- amber from 100 ms, red from 250 -- and to a hub far from its probes
 * that was one colour all day: 19 of 27 real lines had a middle reading past
 * 100 ms, and "which hours were slowest" (issue #2) was left to shades of amber.
 *
 * Slower counts by a margin a person would feel as well as by share: on a 4 ms
 * line, 8 ms is twice the usual and still nothing.
 */
export type Tone = "none" | "plain" | "ok" | "warn" | "hot" | "timeout"
/** 0 the colour itself, 2 on the way to the next. */
export type Depth = 0 | 2

/** Each step up: how many times the usual, and how many ms over it, both reached. */
const STEPS: [share: number, over: number, tone: Tone, depth: Depth][] = [
  [1.7, 60, "hot", 0],
  [1.4, 30, "warn", 2],
  [1.2, 15, "warn", 0],
  [1.1, 5, "ok", 2],
]

/** `clear` is the line's `usual`; without one there is nothing to call the reading by. */
export function blockTier(v: number | null | undefined, clear: number | null | undefined): { tone: Tone; depth: Depth } {
  if (v === undefined) return { tone: "none", depth: 0 }
  if (v === null) return { tone: "timeout", depth: 2 }
  if (typeof clear !== "number") return { tone: "plain", depth: 0 }
  const step = STEPS.find(([share, over]) => v >= clear * share && v - clear >= over)
  return step ? { tone: step[2], depth: step[3] } : { tone: "ok", depth: 0 }
}

/**
 * `colours`, one to each block of a strip, as one background: a stretch of one colour is a piece
 * of it, which is two stops of the gradient. A long one is cut at every fifth of the strip, for
 * nine stops at least, however few the colours: up to four, up to eight and more are each drawn by
 * a program of their own on the graphics card, made as the first such strip scrolls into view, and
 * the page stood still for 80 ms. More stops at the very end do not count, the browser drops them.
 */
export function banded(colours: string[]): string {
  const fifth = colours.length / 5
  const pieces = colours.flatMap((colour, i) => (colour === colours[i + 1] && (i + 1) % fifth ? [] : `${colour} 0 ${((i + 1) * 100) / colours.length}%`))
  return `linear-gradient(to right, ${pieces.join()})`
}

/**
 * What a line does when it is clear: the edge of the fastest tenth of a day's
 * answers. Not the middle one: a route that takes the long way round for most
 * of the day -- 205 ms, and 106 in the small hours -- has the long way for its
 * middle, and would never be seen to slow down. Nor the fastest of all, which
 * one lucky answer sets.
 */
export function usual(answers: (number | null)[]): number | null {
  const sorted = answers.filter((v) => v !== null).sort((a, b) => a - b)
  return sorted.length ? sorted[Math.floor(sorted.length / 10)] : null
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
