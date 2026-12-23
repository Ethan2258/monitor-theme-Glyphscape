/**
 * The browser's own bar over a phone's page takes the page's colour: it followed
 * the system's, white over a page the visitor had set dark.
 */
let bar: HTMLMetaElement | null = null

/** Reads the page's colour again, for whoever has changed it by other means than the root's `dark` and `wraith`. */
export function tint() {
  if (bar) bar.content = getComputedStyle(document.documentElement).getPropertyValue("--background").trim()
}

/** Puts the colour on the page and keeps it in step with the palette. */
export function startTint() {
  const root = document.documentElement
  bar = Object.assign(document.createElement("meta"), { name: "theme-color" })
  tint()
  document.head.append(bar)
  // Read again only once the palette is another one, and in the next frame, which
  // works the page's styles out anyway. The root's class changes at both ends of
  // every view transition too, and reading the colour on the spot made the browser
  // style the whole page for this alone, a frame's worth of work each time.
  const palette = () => `${root.classList.contains("dark")} ${root.classList.contains("wraith")}`
  let tinted = palette()
  new MutationObserver(() => {
    const now = palette()
    if (now === tinted) return
    tinted = now
    requestAnimationFrame(tint)
  }).observe(root, { attributeFilter: ["class"] })
  // Where the palette blends on the root itself (`.palette-fade`), the class can go
  // while the colour is still on its way: read again once it is there.
  for (const over of ["transitionend", "transitioncancel"] as const) {
    root.addEventListener(over, (e) => {
      if (e.target === e.currentTarget && e.propertyName === "--background") tint()
    })
  }
}
