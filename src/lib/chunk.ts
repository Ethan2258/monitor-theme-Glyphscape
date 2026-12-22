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
