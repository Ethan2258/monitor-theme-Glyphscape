/// <reference types="node" />
import assert from "node:assert/strict"
import { inView, nearest } from "./cursor.ts"

const rows = [0, 60, 120, 180, 240].map((ts) => ({ ts }))
assert.deepEqual(inView(rows, [0, 240]), [0, 4])
// Zoomed, the rows either side of the view are drawn but not the cursor's.
const zoomed = inView(rows, [30, 200])
assert.deepEqual(zoomed, [1, 3])
assert.deepEqual([-50, 80, 95, 230].map((ts) => nearest(rows, ts, zoomed)), [1, 1, 2, 3])
assert.deepEqual(inView(rows, [60, 180]), [1, 3], "the edges are in view")
// Between two rows, or with none at all, there is nothing to stand on.
assert.equal(nearest(rows, 90, inView(rows, [70, 110])), -1)
assert.equal(nearest([], 90, inView([], [0, 240])), -1)
console.log("cursor 校验通过")
