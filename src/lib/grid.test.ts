// How many cards go in a row (grid.ts). Run with `npm test`.
import assert from "node:assert/strict"
import { across } from "./grid.ts"

// One card alone in the last row is what is avoided, where a column fewer does it.
assert.equal(across(9, 4), 3)
assert.equal(across(5, 4), 3)
assert.equal(across(4, 3), 2)
// Not where a column fewer leaves one alone as well, nor where none is alone.
for (const n of [1, 2, 3, 4, 6, 7, 8, 10, 11, 12, 13, 16]) assert.equal(across(n, 4), 4, `${n} 台`)
for (const n of [1, 2, 3, 5, 6, 7, 8, 9]) assert.equal(across(n, 3), 3, `${n} 台`)
// A long list keeps its columns: a row more of everything costs more than a gap at its end.
for (const n of [17, 21, 33]) assert.equal(across(n, 4), 4, `${n} 台`)
for (const n of [10, 16]) assert.equal(across(n, 3), 3, `${n} 台`)

console.log("grid 校验通过")
