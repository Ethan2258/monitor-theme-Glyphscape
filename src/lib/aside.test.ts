/// <reference types="node" />
import assert from "node:assert/strict"
import { setAside } from "./aside.ts"

// A page 900 px tall, its cards in rows of `cols`, 400 px a row, scrolled by `scrolled`.
function page(rows: number, cols: number, scrolled = 0) {
  const cards = Array.from({ length: rows * cols }, (_, i) => {
    const top = Math.floor(i / cols) * 400 - scrolled
    return {
      i, off: false,
      getBoundingClientRect: () => ({ top, bottom: top + 380 }),
      contains: (el: unknown) => el === i,
      toggleAttribute(name: string, on: boolean) {
        assert.equal(name, "data-aside")
        this.off = on
      },
    }
  })
  const frames: (() => void)[] = []
  let scroll: (() => void) | null = null
  return {
    cards,
    off: () => cards.filter((c) => c.off).map((c) => c.i),
    tick: () => frames.splice(0).forEach((f) => f()),
    scroll: () => scroll?.(),
    listening: () => scroll !== null,
    env: {
      height: 900,
      focus: null as unknown,
      frame: (f: () => void) => void frames.push(f),
      onScroll: (f: () => void) => {
        scroll = f
        return () => void (scroll = null)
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
console.log("aside 校验通过")
