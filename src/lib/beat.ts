/**
 * One beat, thirty to the second, for everything on the page that moves slowly
 * enough to need no more: the scene at the head of the page, the globe while it
 * only cruises, the figures rolling to a new value.
 *
 * Each used to ask for every frame of the display and skip the ones that came
 * too soon. The browser goes through a whole frame -- style, layout, paint,
 * commit -- for a callback that does nothing, so on a 165 Hz display that was
 * 165 of them a second for 28 drawn; and the scene and the globe, each keeping
 * its own time, drew on different ones. Here they are drawn in the same frame,
 * and between beats the main thread sleeps.
 *
 * No imports, so the node test can load it.
 */

/** Beats a second. */
export const BEAT_FPS = 30
// 2 ms of slack: a 60 Hz display's frames land a little either side of 33.3 ms
// apart, and it keeps an even 30 rather than dropping to 20.
const GAP = 1000 / BEAT_FPS - 2
// How long before the beat is due the timer hands over to requestAnimationFrame:
// room for a timer that fires late, and still past the frame before it at 60 Hz.
const LEAD = 6

let last = -Infinity
let seq = 0
let frame = 0
let timer: ReturnType<typeof setTimeout> | undefined
const waiting = new Map<number, FrameRequestCallback>()

function run(now: number) {
  frame = 0
  // Rather a frame early than late: too soon, it takes the next one.
  if (now - last < GAP) {
    frame = requestAnimationFrame(run)
    return
  }
  last = now
  const due = [...waiting]
  for (const [id, fn] of due) {
    // Cancelled by one before it in the same beat.
    if (!waiting.delete(id)) continue
    try {
      fn(now)
    } catch (e) {
      // One that fails takes none of the others with it, as with the browser's own.
      reportError(e)
    }
  }
}

function schedule() {
  if (frame || timer !== undefined) return
  const wait = last + GAP - performance.now() - LEAD
  if (wait <= 0) {
    frame = requestAnimationFrame(run)
    return
  }
  timer = setTimeout(() => {
    timer = undefined
    if (waiting.size) frame = requestAnimationFrame(run)
  }, wait)
}

/** `requestAnimationFrame` for the next beat. The id is negative, so it is never one of the browser's. */
export function requestBeat(fn: FrameRequestCallback): number {
  waiting.set(--seq, fn)
  schedule()
  return seq
}

/** Cancels what either `requestBeat` or `requestAnimationFrame` returned. */
export function cancelFrame(id: number) {
  if (id < 0) waiting.delete(id)
  else cancelAnimationFrame(id)
}
