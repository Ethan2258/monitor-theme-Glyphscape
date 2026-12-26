/// <reference types="node" />
import assert from "node:assert/strict"
import { setAside } from "./aside.ts"

// A page 900 px tall, its cards in rows of `cols`, 400 px a row, scrolled by `scrolled`.
function page(rows: number, cols: number, scrolled = 0) {
  let moved = 0
  const cards = Array.from({ length: rows * cols }, (_, i) => {
    const top = Math.floor(i / cols) * 400 - scrolled
    return {
      i, off: false,
      getBoundingClientRect: () => ({ top: top - moved, bottom: top + 380 - moved }),
      contains: (el: unknown) => el === i,
      toggleAttribute(name: string, on: boolean) {
        assert.equal(name, "data-aside")
        this.off = on
      },
    }
  })
  const frames: (() => void)[] = []
  const listeners = new Set<() => void>()
  return {
    cards,
    off: () => cards.filter((c) => c.off).map((c) => c.i),
    tick: () => frames.splice(0).forEach((f) => f()),
    scroll: () => listeners.forEach((f) => f()),
    /** Whether a card on the screen is empty. */
    empty: () => cards.some((c) => c.off && c.getBoundingClientRect().top < 900 && c.getBoundingClientRect().bottom > 0),
    /** The page moves up by `by`, without a scroll: a shorter head. */
    move: (by: number) => void (moved += by),
    listening: () => listeners.size,
    waiting: () => frames.length,
    env: {
      height: 900,
      focus: null as unknown,
      frame: (f: () => void) => void frames.push(f),
      onScroll: (f: () => void) => {
        const run = () => f()
        listeners.add(run)
        return () => void listeners.delete(run)
      },
    },
  }
}

// Every card in sight, however little of it, stays; the ones just out of sight
// step aside; the far ones the browser leaves out by itself, so they are left alone.
{
  const p = page(20, 2)
  setAside(p.cards, p.env)
  const off = p.off()
  assert.ok([0, 1, 2, 3, 4, 5].every((i) => !off.includes(i)), "看得见的卡片不能让开")
  assert.ok([6, 7, 8, 9, 10, 11].every((i) => off.includes(i)), "屏幕下方紧挨着的要让开")
  assert.ok(!off.includes(39), "很远的卡片不用动")
}
// Above as well as below.
{
  const p = page(20, 1, 4000)
  setAside(p.cards, p.env)
  const off = p.off()
  assert.ok(off.includes(9) && off.includes(13) && !off.includes(10) && !off.includes(12), "上下两侧都要让开")
}

// Let back over several frames, the nearest first, and not before asked to.
{
  const p = page(20, 4)
  const back = setAside(p.cards, p.env)
  const all = p.off()
  p.tick()
  assert.deepEqual(p.off(), all, "换色之前不放回")
  back()
  let left = all.length, frames = 0
  while (p.off().length && frames < 100) {
    p.tick()
    const now = p.off()
    assert.ok(left - now.length <= 8, "一帧不能放回太多")
    if (now.length && now.length < all.length) assert.ok(Math.min(...now) > all[0], "离屏幕近的先放回")
    left = now.length
    frames++
  }
  assert.deepEqual(p.off(), [], "最后要全部放回")
  assert.ok(frames > 2, "要分几帧放回")
  assert.ok(!p.listening(), "放完要停止监听滚动")
  p.tick()
  assert.equal(p.waiting(), 0, "放完要停下每帧的检查")
}

// Scrolled meanwhile, all of them at once: a reader must never meet an empty card.
{
  const p = page(20, 4)
  const back = setAside(p.cards, p.env)
  p.scroll()
  assert.deepEqual(p.off(), [], "一滚动就全部放回")
  assert.ok(!p.listening())
  back()
  p.tick()
  p.tick()
  assert.deepEqual(p.off(), [])
}

// The card holding the keyboard's focus stays: out of the page, it would lose it.
{
  const p = page(20, 1)
  p.env.focus = 4
  setAside(p.cards, p.env)
  assert.ok(!p.off().includes(4) && p.off().includes(5), "持有焦点的卡片不能让开")
}

// A second switch before the first is done: whatever the first lets back, all are back in the end.
{
  const p = page(20, 4)
  const one = setAside(p.cards, p.env)
  one()
  p.tick()
  p.tick()
  const two = setAside(p.cards, p.env)
  two()
  for (let i = 0; i < 100; i++) p.tick()
  assert.deepEqual(p.off(), [])
}

// The second cut the first short: what the first lets back must not come back
// into the second's dissolve, and nothing of the first's may stay behind.
{
  const p = page(20, 4)
  const one = setAside(p.cards, p.env)
  const two = setAside(p.cards, p.env)
  const all = p.off()
  one()
  for (let i = 0; i < 20; i++) p.tick()
  assert.deepEqual(p.off(), all, "第一次的放回不能混进第二次的溶解")
  assert.equal(p.listening(), 1, "第一次的监听要拆掉")
  two()
  for (let i = 0; i < 100; i++) p.tick()
  assert.deepEqual(p.off(), [])
  // Aside for the first, on the screen by the second.
  setAside(p.cards, p.env)
  p.move(400)
  setAside(p.cards, p.env)
  assert.ok(!p.empty(), "已经看得见的要放回")
}

// Leaving the realm takes up to 88 px off the head of the page, and a list
// sorted by latency re-sorts itself in the middle of a dissolve. No scroll says
// so: what that brings onto the screen is back by the next frame, long before the
// rest are let back.
{
  const p = page(20, 4, 290)
  setAside(p.cards, p.env)
  assert.ok(p.off().includes(12))
  p.tick()
  p.tick()
  p.move(88)
  p.tick()
  const off = p.off()
  assert.ok(!off.includes(12) && !off.includes(15), "移进屏幕的要立即放回")
  assert.ok(off.includes(16), "其余的照旧让开")
}
// A taller window shows more of the list.
{
  const p = page(20, 4)
  setAside(p.cards, p.env)
  p.env.height = 1300
  p.tick()
  assert.ok(!p.off().includes(12) && p.off().includes(16), "窗口拉高后看得见的要放回")
}
// Moved onto the screen while they come back, as a push re-sorts the list: first of all.
{
  const p = page(20, 4)
  const back = setAside(p.cards, p.env)
  back()
  p.move(1100)
  p.tick()
  assert.ok(!p.empty(), "放回时先放看得见的")
}

// A card's colours change as it comes back, which starts every transition of
// colour in it unless they are held still: whoever holds them learns when the
// last card has been drawn, and no sooner.
{
  const p = page(20, 4)
  let told = false
  void setAside(p.cards, p.env)().then(() => (told = true))
  while (p.off().length) {
    p.tick()
    await Promise.resolve()
    assert.ok(!told, "最后一批还没画就放开，它们的颜色会各自渐变")
  }
  p.tick()
  await Promise.resolve()
  assert.ok(told, "全部画完就放开")
  // Scrolled back into the page all at once, none aside to begin with, or taken over by the next.
  for (const [name, meanwhile] of [["滚动", () => p.scroll()], ["没有让开的", () => {}], ["被后一次接管", () => void setAside(p.cards, p.env)]] as const) {
    const back = setAside(name === "没有让开的" ? [] : p.cards, p.env)
    meanwhile()
    told = false
    void back().then(() => (told = true))
    p.tick()
    await Promise.resolve()
    assert.ok(told, name)
  }
}
console.log("aside 校验通过")
