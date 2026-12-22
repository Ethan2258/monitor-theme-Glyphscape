/// <reference types="node" />
import assert from "node:assert/strict"
import { hubNow, hubOffset, learnClock } from "./clock.ts"

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 50, `${a} vs ${b}`)

// Until the hub says, and from hubs that never do, the browser's own clock.
near(hubNow(), Date.now())
learnClock([{ last_seen: 1_700_000_000 }, { last_seen: 0, last_seen_ago: null }])
near(hubNow(), Date.now())

// A browser ten minutes fast.
const hub = Math.floor(Date.now() / 1000) - 600
learnClock([{ last_seen: hub - 1, last_seen_ago: 1 }])
assert.ok(Math.abs(hubOffset() + 600_000) < 1_500)

// The seconds of rounding and transit do not move it from push to push.
const settled = hubOffset()
learnClock([{ last_seen: hub - 1, last_seen_ago: 2 }])
assert.equal(hubOffset(), settled)

// Clocks a second or two apart count as together.
learnClock([{ last_seen: Math.floor(Date.now() / 1000) - 3, last_seen_ago: 1 }])
assert.equal(hubOffset(), 0)

// A hub five seconds off sits on the edge of that: transit and rounding take it
// to either side from push to push, and the offset does not flap with them.
const five = () => Math.floor(Date.now() / 1000)
learnClock([{ last_seen: five() + 7, last_seen_ago: 0 }])
const edge = hubOffset()
assert.ok(edge > 5_000)
learnClock([{ last_seen: five() + 5, last_seen_ago: 0 }])
assert.equal(hubOffset(), edge)
// Set right, it goes.
learnClock([{ last_seen: five(), last_seen_ago: 0 }])
assert.equal(hubOffset(), 0)
console.log("clock 校验通过")
