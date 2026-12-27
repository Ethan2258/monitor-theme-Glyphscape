// The addresses the built page names, as pack.mjs checks them. Run with `npm test`.
import assert from "node:assert/strict"

import { wrongRefs } from "./page-refs.mjs"

const files = ["dist/index.html", "dist/favicon.svg", "dist/boot.js", "dist/assets/boot-1.js", "dist/assets/index-2.js", "dist/assets/index-3.css"]
const wrong = (head) => wrongRefs(`<!doctype html><html><head>${head}</head><body></body></html>`, files)

// The page as it is built.
assert.deepEqual(wrong(`
  <link rel="icon" href="/favicon.svg" />
  <script src="/assets/boot-1.js" ></script>
  <script type="module" crossorigin src="/assets/index-2.js"></script>
  <link rel="stylesheet" crossorigin href="/assets/index-3.css">
  <link rel="preload" as="fetch" href="/api/nodes">
  <meta name="viewport" content="width=device-width">
  <script>location.href = "nowhere.js"</script>`), [])

// Each of these was let through, or is refused, however it is written.
for (const [head, says] of [
  ['<script src="/boot.js"></script>', /assets\//],
  ["<script src='/boot.js'></script>", /assets\//],
  ["<script src=/boot.js></script>", /assets\//],
  ['<script src="/assets/gone.js"></script>', /不在包里/],
  ["<link rel='modulepreload' href='/assets/gone.js'>", /不在包里/],
  ['<script src="assets/boot-1.js"></script>', /写起/],
  ['<script src="./assets/boot-1.js"></script>', /写起/],
  ['<script src="//elsewhere.example/a.js"></script>', /写起/],
  ['<script src="https://elsewhere.example/a.js"></script>', /写起/],
  ['<link rel="preload" as="fetch" href="/api/nodes" crossorigin="">', /crossorigin/],
  ["<LINK rel=preload as=fetch href=/api/nodes crossorigin>", /crossorigin/],
]) {
  const found = wrong(head)
  assert.equal(found.length, 1, head)
  assert.match(found[0], says, head)
}
// What is commented out is not named.
assert.deepEqual(wrong('<!-- <script src="gone.js"></script> -->'), [])
// The hub stamps the icon's address with its digest.
assert.deepEqual(wrong('<link rel="icon" href="/favicon.svg?v=1a2b3c4d">'), [])

console.log("the built page's addresses are checked")
