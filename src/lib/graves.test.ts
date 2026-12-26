import assert from "node:assert/strict"

import { graveSize } from "./graves.ts"

// The tallest cross the engine can paint, over the highest its ground rises:
// scene.js, `paintGround` and `hill`.
const tallest = (side: number, size: number) => {
  const u = side * 0.075 * size
  const height = u * 1.6 * 1.15
  const half = (u * 1.6 * 0.75 * 0.28) / 2
  return side * 0.026 + height - u * 0.15 + half * Math.sin(0.125)
}

// Whatever the head's height, it stays clear of the text wherever there is room for one at all.
for (let side = 200; side <= 1400; side += 7) {
  for (let room = side * 0.026 + 32; room < 400; room += 3) {
    const size = graveSize(room, side)
    assert.ok(size <= 0.65 && size >= 0.2, `${side} ${room}: ${size}`)
    if (size > 0.2) assert.ok(tallest(side, size) <= room, `边长 ${side}、空隙 ${room} 时十字架高 ${tallest(side, size)}`)
  }
}

// Room to spare makes them no larger, and none leaves the least of them.
assert.equal(graveSize(1000, 598), 0.65)
assert.equal(graveSize(Infinity, 598), 0.65)
assert.equal(graveSize(0, 598), 0.2)
assert.equal(graveSize(-80, 598), 0.2)

// In steps, so a text a pixel off does not paint the graveyard anew.
assert.equal(graveSize(60, 598), graveSize(60.4, 598))

console.log("graves 校验通过")
