import assert from "node:assert/strict"

import { slide } from "./bar.ts"

// What prints as nothing draws nothing: a pixel clear of the track, which seldom
// begins on a whole one, and showed the bar's end in its first.
const CLEAR = "translateX(calc(-100% - 1px))"
assert.equal(slide(null, 4), CLEAR)
assert.equal(slide(0, 4), CLEAR)
assert.equal(slide(0.04, 4), CLEAR, "写作 0.0 % 的不画")

// The least that prints is a whole round dot, not a sliver of one.
assert.equal(slide(0.05, 4), "translateX(max(-100% + 4px, -99.95%))")
assert.equal(slide(56, 6), "translateX(max(-100% + 6px, -44%))")

// Full is full, however far past.
assert.equal(slide(100, 4), "translateX(max(-100% + 4px, 0%))")
assert.equal(slide(2048, 4), "translateX(max(-100% + 4px, 0%))")
assert.equal(slide(-3, 4), CLEAR)

console.log("bar 校验通过")
