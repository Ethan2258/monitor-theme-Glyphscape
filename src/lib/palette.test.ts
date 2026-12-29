/// <reference types="node" />
import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"

/**
 * A switch of palette holds, by name, everything with a transition
 * (`.palette-swap` and `.palette-hold`, index.css). A new `transition-*` utility missing there would
 * fade by itself under the dissolve, so it is caught here instead.
 */
const src = new URL("../", import.meta.url)
const css = readFileSync(new URL("index.css", src), "utf8")
const hold = /:root:is\(\.palette-swap, \.palette-hold\) :is\((.*)\),?$/m.exec(css)
assert.ok(hold, "index.css 里没有 .palette-hold")
// As the class is written in the page, without the backslashes CSS wants before brackets.
const held = new Set(hold[1].split(/,\s*(?=\.)/).map((s) => s.trim().slice(1).replaceAll("\\", "")))

const used = new Set<string>()
const dashed: string[] = []
for (const file of readdirSync(src, { recursive: true, encoding: "utf8" }).map((f) => f.replaceAll("\\", "/"))) {
  if (!file.endsWith(".tsx")) continue
  const code = readFileSync(new URL(file, src), "utf8").replace(/\/\*[^]*?\*\/|^\s*\/\/.*$/gm, "")
  // The utilities, with or without a variant before them: a word in a string.
  for (const [, name] of code.matchAll(/["'`\s:](transition(?:-(?:all|colors|opacity|shadow|transform|\[[^\]\s]+\]|\([^)\s]+\)))?)(?=["'`\s])/g)) used.add(name)
  for (const [words] of code.matchAll(/(["'`])[^"'`]*\1?/g)) if (/\brounded/.test(words) && /\bborder-dashed\b/.test(words)) dashed.push(file)
}
assert.ok(used.size >= 3, "没有找到任何 transition 类，这个检查失效了")
for (const name of used) assert.ok(held.has(name), `${name} 不在 index.css 的 .palette-hold 里`)
// The first box with round corners and a dashed edge holds Chrome's graphics card
// up for 125 ms, and the page with it: a search without a match, a chart that failed.
assert.deepEqual(dashed, [], "圆角框用了虚线边")

/**
 * A palette blends on the root, by name (`:root.palette-fade`): a colour left out
 * of its list, or not registered, jumps while the rest fades. And only there: an
 * inherited colour that an element fades again starts over on every frame, and
 * the overview's text stayed dark on a page gone dark for half a second.
 */
const rules = css.replace(/\/\*[^]*?\*\//g, "")
const block = (selector: string) => {
  const at = rules.indexOf(`\n${selector} {`)
  assert.ok(at >= 0, `index.css 里没有 ${selector}`)
  return rules.slice(rules.indexOf("{", at) + 1, rules.indexOf("}", at))
}
const PALETTES = [":root", ".dark", ":root.wraith:not(.dark)", ":root.wraith.dark"].map((selector) => ({
  selector,
  colours: new Map([...block(selector).matchAll(/(--[\w-]+):\s*((?:#|rgb)[^;]+);/g)].map(([, name, value]) => [name, value])),
}))
const faded = new Set(/transition-property:([^;]+);/.exec(block(":root.palette-fade"))?.[1].split(",").map((s) => s.trim()))
const registered = new Set([...rules.matchAll(/@property (--[\w-]+)/g)].map(([, name]) => name))
const names = [...PALETTES[0].colours.keys()]
assert.ok(names.length > 25, "没有读到配色的变量，这个检查失效了")
for (const { selector, colours } of PALETTES) assert.deepEqual([...colours.keys()].sort(), [...names].sort(), `${selector} 的变量和 :root 的不一致`)
for (const name of names) {
  assert.ok(faded.has(name), `${name} 不在 :root.palette-fade 的过渡清单里`)
  assert.ok(registered.has(name), `${name} 没有用 @property 登记，过渡不了`)
}
for (const [, selector, body] of rules.matchAll(/([^{}]+)\{([^{}]*)\}/g))
  if (selector.trim() !== ":root.palette-fade") assert.ok(!/transition(?:-property)?:[^;]*--/.test(body), `${selector.trim()} 自己又过渡了一次变量`)

/**
 * What is written over a scene needs 4.5:1 with the scene behind it, so more on
 * the page's own colour: a carp takes a tenth of that at most, the sky of the
 * light realm with a ghost before it a fifth (both measured).
 */
const light = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05)
for (const { selector, colours } of PALETTES)
  for (const name of ["--over-muted", "--over-hot", "--over-warn"]) {
    const got = contrast(colours.get(name)!, colours.get("--background")!)
    const need = selector === ":root.wraith:not(.dark)" ? 5.7 : 5
    assert.ok(got >= need, `${selector} 的 ${name} 在底色上只有 ${got.toFixed(2)}:1，要 ${need}:1`)
  }
console.log("palette 校验通过")
