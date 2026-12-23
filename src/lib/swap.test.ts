import { headed, swapper } from "./swap.ts"

let failed = 0
function eq(got: unknown, want: unknown, what: string) {
  const [a, b] = [JSON.stringify(got), JSON.stringify(want)]
  if (a !== b) {
    failed++
    console.error(`✗ ${what}\n    得到 ${a}\n    期望 ${b}`)
  }
}

// The root's classes, and view transitions run by hand: the browser takes its
// snapshot between the start of one and its change.
const held = new Set<string>()
const classes = { add: (c: string) => void held.add(c), remove: (c: string) => void held.delete(c) }
type Run = { change: () => void; finish: () => void; fail: () => void }
const runs: Run[] = []
const start = (change: () => void) => {
  let finish = () => {}
  let fail = () => {}
  const finished = new Promise<void>((yes, no) => { finish = yes; fail = () => no(new Error("skipped")) })
  const never = new Promise<void>(() => {})
  runs.push({ change, finish, fail })
  return { ready: never, updateCallbackDone: never, finished }
}
const settle = () => new Promise((r) => setTimeout(r, 0))

const swap = swapper(classes, start)
let page = "light"
swap(() => { page = "dark" })
eq([...held], [], "快照之前不加类，免得多算一遍样式")
runs[0].change()
eq([page, [...held]], ["dark", ["palette-swap"]], "换色和压住过渡在同一步")
runs[0].finish()
await settle()
eq([...held], [], "溶解结束后放开")

// Two quick ones: the first, cut short, does not let go of the second's hold.
swap(() => { page = "light" })
swap(() => { page = "dark" })
runs[1].change()
runs[2].change()
runs[1].fail()
await settle()
eq([page, [...held]], ["dark", ["palette-swap"]], "前一次被打断，后一次仍压住")
runs[2].finish()
await settle()
eq([...held], [], "后一次结束才放开")

// A change that throws still lets go.
swap(() => { throw new Error("boom") })
try { runs[3].change() } catch { /* the browser reports it */ }
runs[3].fail()
await settle()
eq([...held], [], "换色出错也会放开")

// Picking twice before the first has been drawn: the second is a change, though
// the page still shows what it asks for.
const dark = headed(false)
eq(dark(true), true, "浅色时选深色")
eq(dark(false), true, "深色还没画出来就选回浅色，也算一次切换")
eq(dark(false), false, "已经在去浅色的路上")

if (failed) {
  console.error(`\n${failed} 项不通过`)
  throw new Error("swap 校验未通过")
}
console.log("swap 校验通过")
