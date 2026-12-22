/**
 * A part of the page in a file of its own, fetched once and shared by whoever
 * asks: a prefetch, a hover, the page itself. A fetch that failed is forgotten,
 * so the next one to ask tries again; kept, one dropped prefetch left the part
 * unable to load for as long as the tab was open.
 */
export type Chunk<T> = { load: () => Promise<T>; ready: () => T | null }

export function chunk<T>(fetchFile: () => Promise<T>): Chunk<T> {
  let ready: T | null = null
  let request: Promise<T> | null = null
  return {
    ready: () => ready,
    load: () =>
      (request ??= fetchFile().then(
        (part) => (ready = part),
        (e: unknown) => {
          request = null
          throw e
        },
      )),
  }
}

/**
 * Hands `file` to `got` once it is here: at once if it already is, or else
 * asked for, and again after `wait` ms, then twice that, until it comes or the
 * function returned is called. For what draws itself when it can and has no
 * place for a button to try again: a scene whose engine was lost to a dropped
 * connection stayed blank until the page was reloaded.
 */
export function persist<T>(file: Chunk<T>, got: (part: T) => void, wait = 5_000): () => void {
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const ready = file.ready()
  if (ready !== null) got(ready)
  else {
    const ask = () => {
      void file.load().then(
        (part) => {
          if (!stopped) got(part)
        },
        () => {
          if (stopped) return
          timer = setTimeout(ask, wait)
          wait *= 2
        },
      )
    }
    ask()
  }
  return () => {
    stopped = true
    clearTimeout(timer)
  }
}
