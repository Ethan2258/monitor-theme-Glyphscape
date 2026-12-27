/**
 * What is wrong with the addresses dist/index.html names in its head, a line
 * each; `files` is what goes into the package. A file it names must be there,
 * and a script or a part of one under assets/, which a hub lets the browser keep
 * for good: at any other address it is asked after on every visit, and the page
 * waits for the answer.
 */
export function wrongRefs(page, files) {
  const wrong = []
  for (const [tag] of page.replace(/<!--[^]*?-->/g, "").matchAll(/<(?:script|link)\b[^>]*>/gi)) {
    const [, double, single, bare] = /\s(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(tag) ?? []
    const href = double ?? single ?? bare
    if (href === undefined || href.startsWith("data:")) continue
    const path = href.split(/[?#]/)[0]
    if (!/^\/(?!\/)/.test(href)) wrong.push(`${href} 不是从 / 写起的地址，节点页（/node/…）上找不到它`)
    else if (href.startsWith("/api/")) {
      if (/\scrossorigin/i.test(tag)) wrong.push(`预取 ${href} 时带了 crossorigin，Safari 接不上，会问两次`)
    } else if (!files.includes(`dist${path}`)) wrong.push(`${href} 不在包里`)
    else if (!path.startsWith("/assets/") && !/\srel=["']?(?:icon|apple-touch-icon)\b/i.test(tag)) wrong.push(`${href} 不在 assets/ 下，每次打开都要重新问`)
  }
  return wrong
}
