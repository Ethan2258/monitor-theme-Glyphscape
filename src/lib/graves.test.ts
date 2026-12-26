import assert from "node:assert/strict"

import { graveSize, steady } from "./graves.ts"

// The tallest cross the engine can paint, over the highest its ground rises:
// scene.js, `paintGround` and `hill`.
const tallest = (side: number, size: number) => {
  const u = side * 0.075 * size
  const height = u * 1.6 * 1.15
  const half = (u * 1.6 * 0.75 * 0.28) / 2
  return side * 0.026 + height - u * 0.15 + half * Math.sin(0.125)
}

// Whatever the head's height, it stays clear of the text; and without the room, none stands.
for (let side = 200; side <= 1400; side += 7) {
  for (let room = -40; room < 400; room += 3) {
    const size = graveSize(room, side)
    assert.ok(size === 0 || (size <= 0.65 && size >= 0.15), `${side} ${room}: ${size}`)
    if (size) assert.ok(tallest(side, size) <= room, `边长 ${side}、空隙 ${room} 时十字架高 ${tallest(side, size)}`)
  }
}

// Room to spare makes them no larger.
assert.equal(graveSize(1000, 598), 0.65)
assert.equal(graveSize(Infinity, 598), 0.65)
assert.equal(graveSize(0, 598), 0)

// In steps, so a text a pixel off does not paint the graveyard anew.
assert.equal(graveSize(60, 598), graveSize(60.4, 598))

// A line that wraps and unwraps moves the text back and forth: they shrink once and stay.
const hold = steady()
assert.deepEqual([0.5, 0.45, 0.5, 0.45, 0.5].map((size) => hold(390, "/", size)), [0.5, 0.45, 0.45, 0.45, 0.45])
assert.equal(hold(390, "/node/1", 0.6), 0.6, "另一页另算")
assert.equal(hold(390, "/", 0.5), 0.45, "回来还是原来的大小")
assert.equal(hold(430, "/", 0.5), 0.5, "换了宽度重新算")
assert.equal(hold(390, "/", 0.5), 0.5)

console.log("graves 校验通过")
