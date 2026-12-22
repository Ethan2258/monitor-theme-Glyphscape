import { StrictMode } from "react"
import { flushSync } from "react-dom"
import { createRoot } from "react-dom/client"

// The figures' typeface. One file a script, fetched by unicode-range: a page
// of digits and Latin letters loads the Latin file and nothing else.
import "@fontsource-variable/geist-mono/wght.css"

import { registerHomeUnmount } from "./lib/admin"
import App from "./App.tsx"
import { Fallback } from "./components/Fallback.tsx"
import "./index.css"

// The browser's own bar over a phone's page takes the page's colour: it followed
// the system's, white over a page the visitor had set dark.
const bar = Object.assign(document.createElement("meta"), { name: "theme-color" })
const tint = () => {
  bar.content = getComputedStyle(document.documentElement).getPropertyValue("--background").trim()
}
tint()
document.head.append(bar)
new MutationObserver(tint).observe(document.documentElement, { attributeFilter: ["class"] })

const root = createRoot(document.getElementById("root")!)
registerHomeUnmount(() => flushSync(() => root.unmount()))
root.render(
  <StrictMode>
    <Fallback>
      <App />
    </Fallback>
  </StrictMode>,
)
