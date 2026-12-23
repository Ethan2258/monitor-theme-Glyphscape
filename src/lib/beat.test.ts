/// <reference types="node" />
import assert from "node:assert/strict"

// A display of `hz`, with a clock the test moves: requestAnimationFrame and
// setTimeout both run on it.
let clock = 0
let ids = 0
let frames = 0
let rafs = new Map<number, FrameRequestCallback>()
let timers = new Map<number, { at: number; fn: () => void }>()
const errors: unknown[] = []
Object.assign(globalThis, {
  requestAnimationFrame: (fn: FrameRequestCallback) => (rafs.set(++ids, fn), ids),
  cancelAnimationFrame: (id: number) => rafs.delete(id),
  setTimeout: (fn: () => void, ms: number) => (timers.set(++ids, { at: clock + ms, fn }), ids),
  reportError: (e: unknown) => errors.push(e),
})
performance.now = () => clock

function play(hz: number, seconds: number) {
  frames = 0
  const from = clock
  for (let i = 1; i <= hz * seconds; i++) {
    const vsync = from + (i * 1000) / hz
    for (const [id, t] of [...timers].sort((a, b) => a[1].at - b[1].at)) {
      if (t.at > vsync) continue
      clock = t.at
      timers.delete(id)
      t.fn()
    }
    clock = vsync
    if (!rafs.size) continue
    frames++
    const due = rafs
    rafs = new Map()
    for (const fn of due.values()) fn(vsync)
  }
}

const { requestBeat, cancelFrame } = await import("./beat.ts")

// Two loops share each beat, an even 30 at 60 Hz, and the page sleeps between.
const drawn: [string, number][] = []
const loop = (name: string) => {
  let id = 0
  const step = (now: number) => {
    drawn.push([name, now])
    id = requestBeat(step)
  }
  id = requestBeat(step)
  return () => cancelFrame(id)
}
const stopA = loop("a")
play(60, 1)
const stopB = loop("b")
for (const [hz, low, high] of [[60, 29, 31], [120, 29, 31], [165, 27, 31]] as const) {
  drawn.length = 0
  play(hz, 2)
  const a = drawn.filter(([n]) => n === "a").map(([, t]) => t)
  const b = drawn.filter(([n]) => n === "b").map(([, t]) => t)
  assert.deepEqual(a, b, `${hz} Hz: drawn in the same frames`)
  assert.ok(a.length / 2 >= low && a.length / 2 <= high, `${hz} Hz: ${a.length / 2} a second`)
  assert.ok(frames / 2 <= 61, `${hz} Hz: ${frames / 2} frames a second asked for`)
}

// Stopped, nothing more is asked of the browser.
stopA()
stopB()
drawn.length = 0
play(60, 0.5)
frames = 0
play(60, 0.5)
assert.equal(drawn.length, 0)
assert.equal(frames, 0)

// The first after a rest comes on the next frame, not a beat later.
let at = 0
const asked = clock
requestBeat((now) => (at = now))
play(60, 0.1)
assert.ok(at - asked < 17, `${at - asked} ms`)

// One that fails, or that cancels another due with it, leaves the rest alone.
const ran: string[] = []
requestBeat(() => {
  ran.push("first")
  cancelFrame(second)
  throw new Error("x")
})
const second = requestBeat(() => ran.push("second"))
requestBeat(() => ran.push("third"))
play(60, 0.1)
assert.deepEqual(ran, ["first", "third"])
assert.equal(errors.length, 1)

// The browser's own ids are cancelled too.
cancelFrame(requestAnimationFrame(() => ran.push("raf")))
play(60, 0.1)
assert.deepEqual(ran, ["first", "third"])
console.log("beat 校验通过")
