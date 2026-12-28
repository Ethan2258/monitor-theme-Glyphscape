/**
 * A part of the page in a file of its own, fetched once and shared by whoever
 * asks: a prefetch, a hover, the page itself. A fetch that failed is forgotten,
 * so the next one to ask tries again; kept, one dropped prefetch left the part
 * unable to load for as long as the tab was open.
 */
export type Chunk<T> = {
  load: () => Promise<T>
  ready: () => T | null
  /** Calls `fn` when the part arrives, whoever asked for it, unless what it returns is called first. */
  arrival: (fn: (part: T) => void) => () => void
}

/**
 * Fetches again what the page asks for in its head (vite.config.ts). For a file
 * lost there Safari goes on answering `import` with that loss, and sends nothing,
 * until something else has had it: neither the globe nor the logos came until the
 * page had been loaded again twice.
 */
const refetch = () =>
  Promise.allSettled(Array.from(globalThis.document?.querySelectorAll<HTMLLinkElement>('link[rel=modulepreload][href^="/assets"]') ?? [], ({ href }) => fetch(href, { signal: AbortSignal.timeout(20_000) })))

export function chunk<T>(fetchFile: () => Promise<T>): Chunk<T> {
  let ready: T | null = null
  let request: Promise<T> | null = null
  let lost = false
  const waiting = new Set<(part: T) => void>()
  return {
    ready: () => ready,
    load: () => {
      if (request) return request
      const asked = (lost ? refetch().then(fetchFile) : fetchFile()).then(
        (part) => (ready = part),
        (e: unknown) => {
          request = null
          lost = true
          throw e
        },
      )
      // Apart from what is returned: a waiter that throws is not a failed load.
      void asked.then(
        (part) => waiting.forEach((fn) => fn(part)),
        () => {},
      )
      return (request = asked)
    },
    arrival: (fn) => {
      waiting.add(fn)
      return () => void waiting.delete(fn)
    },
  }
}

const LONGEST_WAIT = 60_000

/**
 * Hands `file` to `got` once it is here: at once if it already is, or else
 * asked for until it comes or the function returned is called. After a failure
 * it is asked for again in `wait` ms, then twice that, up to a minute, and at
 * once when the connection or the visitor comes back; one that arrives because
 * something else asked is handed over too. For what draws itself when it can
 * and has no place for a button to try again: a scene whose engine was lost to a
 * dropped connection stayed blank until the page was reloaded.
 */
export function persist<T>(file: Chunk<T>, got: (part: T) => void, wait = 1_000): () => void {
  const ready = file.ready()
  if (ready !== null) {
    got(ready)
    return () => {}
  }
  let stopped = false
  let asking = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const ask = () => {
    if (asking) return
    asking = true
    clearTimeout(timer)
    file.load().catch(() => {
      asking = false
      if (stopped) return
      timer = setTimeout(again, wait)
      wait = Math.min(wait * 2, LONGEST_WAIT)
    })
  }
  // Nobody is looking at a hidden tab; coming back to it asks.
  const again = () => {
    if (!globalThis.document?.hidden) ask()
  }
  const stop = () => {
    stopped = true
    clearTimeout(timer)
    unwait()
    globalThis.removeEventListener?.("online", again)
    globalThis.removeEventListener?.("visibilitychange", again)
  }
  const unwait = file.arrival((part) => {
    stop()
    got(part)
  })
  globalThis.addEventListener?.("online", again)
  globalThis.addEventListener?.("visibilitychange", again)
  ask()
  return stop
}
