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
for (const file of readdirSync(src, { recursive: true, encoding: "utf8" }).map((f) => f.replaceAll("\\", "/"))) {
  if (!file.endsWith(".tsx")) continue
  const code = readFileSync(new URL(file, src), "utf8").replace(/\/\*[^]*?\*\/|^\s*\/\/.*$/gm, "")
  // The utilities, with or without a variant before them: a word in a string.
  for (const [, name] of code.matchAll(/["'`\s:](transition(?:-(?:all|colors|opacity|shadow|transform|\[[^\]\s]+\]|\([^)\s]+\)))?)(?=["'`\s])/g)) used.add(name)
}
assert.ok(used.size >= 3, "没有找到任何 transition 类，这个检查失效了")
for (const name of used) assert.ok(held.has(name), `${name} 不在 index.css 的 .palette-hold 里`)
console.log("palette 校验通过")
