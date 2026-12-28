import type { Node } from "./api.ts"
import { tint } from "./tint.ts"

type ClickLike = {
  metaKey: boolean
  ctrlKey: boolean
  shiftKey: boolean
  altKey: boolean
  button: number
  preventDefault: () => void
}

type AdminShell = {
  cssHref: string
  cssText: string
  jsSrc: string
  iconHref: string
  title: string
}

const ME_KEY = "inkpond:me"
const NODES_KEY = "inkpond:nodes"
// What an anonymous visitor's list carries. Named rather than leaving out what
// is known to be private, so a field a later hub adds for the panel is not kept
// until it is listed here.
const PUBLIC_FIELDS = [
  "id", "name", "sort", "public", "online", "country", "group", "public_remark", "last_seen", "last_seen_ago",
  "metrics", "os", "kernel", "arch", "virt", "cpu_name", "cpu_cores", "mem_total", "swap_total", "disk_total",
  "agent_version", "price", "currency", "billing_cycle", "expires_at", "expires_in", "traffic_base", "traffic_limit",
  "traffic_mode", "traffic_reset_day", "total_rx", "total_tx", "month_rx", "month_tx", "month_used", "month_start",
  "day_rx", "day_tx",
] as const satisfies readonly (keyof Node)[]
const CONFIG_KEYS = ["inkpond:config", "inkpond:mode", "inkpond:scene-site"] as const

/** Whether any visitor may see a node. */
const isOpen = (node: Node) => node.public !== false

let preloaded = false
let shell: AdminShell | null = null
let meSnapshot: unknown = null
let nodesSnapshot: { nodes: unknown[]; admin?: boolean } | null = null
type Pack = (open: (id: number) => boolean) => unknown
/** `tab` for a page opened again in the same tab, `lasting` for the next visit too; `always`, in the tab, whatever comes of the list. */
type Keep = "tab" | "lasting" | "always"
/** What else is kept beside the list (`keepWithList`), by its key. */
const besides = new Map<string, { pack: Pack; how: Keep }>()
let unmountHome: (() => void) | null = null
let transitioning = false

// Where there is no storage, or it is disabled for the site, naming it throws as well.
const storeOf = (key: string) => (besides.get(key)?.how === "lasting" ? localStorage : sessionStorage)

function readKeptAt<T>(key: string): T | null {
  try {
    return JSON.parse(storeOf(key).getItem(key) ?? "null") as T | null
  } catch {
    return null
  }
}

/** Keeps `value` under `key`; null for nothing. */
function keepAt(key: string, value: unknown) {
  try {
    // Gone before it is written: where there is no room for the new one, the old would pass for it.
    storeOf(key).removeItem(key)
    if (value !== null) storeOf(key).setItem(key, JSON.stringify(value))
  } catch {
    // Then the next page starts as the first one did.
  }
}

function clearThemeCache() {
  try {
    if (typeof localStorage === "undefined") return
    for (const key of CONFIG_KEYS) localStorage.removeItem(key)
  } catch {
    // Ignore storage errors.
  }
}

/** The list, and whatever is kept beside it. */
function removeList() {
  for (const key of [NODES_KEY, ...besides.keys()]) keepAt(key, null)
}

/** Whether the status page is known to be closed, when nothing of it is kept. */
const isClosed = () => (meSnapshot as { public_page?: boolean } | null)?.public_page === false

/** Since then no list has come: nor is an answer on its way at the time to be kept, whoever may see its node. */
let cleared = false
export function clearSnapshots(nodesOnly = false) {
  cleared = true
  nodesSnapshot = null
  removeList()
  if (!nodesOnly) {
    meSnapshot = null
    keepAt(ME_KEY, null)
  }
}

/** Records the latest `/api/me` response so `/admin/` and navigations can mount without waiting on it. */
export function recordMeSnapshot(me: unknown) {
  meSnapshot = me
  if ((me as { public_page?: boolean } | null)?.public_page) return keepAt(ME_KEY, me)
  // A closed page keeps nothing, the list included if it came first.
  keepAt(ME_KEY, null)
  removeList()
}

/**
 * Returns the in-memory or session-cached `/api/me` response, if any. Of a page
 * that is not closed, as only that is kept: anything else there sent visitors
 * off to sign in.
 */
export function readMeSnapshot<T>(): T | null {
  if (meSnapshot) return meSnapshot as T
  const cached = readKeptAt<T & { public_page?: unknown }>(ME_KEY)
  return cached?.public_page === true ? cached : null
}

/**
 * Records the latest `/api/nodes` payload for `/admin/` handoff and immediate return mounts.
 *
 * In memory whole, for the handoff; in the tab's storage, which outlives a sign
 * out, only what any visitor may see. An operator's own list, with addresses,
 * private remarks and unlisted nodes, was otherwise still there afterwards. In
 * memory alone where `write` is false.
 */
export function recordNodesSnapshot(nodes: unknown[], admin?: boolean, write = true) {
  cleared = false
  nodesSnapshot = { nodes, admin }
  if (!write || isClosed()) return
  keepAt(NODES_KEY, (nodes as Node[]).filter(isOpen).map((n) => Object.fromEntries(PUBLIC_FIELDS.map((key) => [key, n[key]]))))
}

/** Returns the in-memory or session-cached node list, if any. */
export function readNodesSnapshot<T>(): T[] | null {
  if (nodesSnapshot?.nodes) return nodesSnapshot.nodes as T[]
  const cached = readKeptAt<{ id?: unknown; name?: unknown }[]>(NODES_KEY)
  return Array.isArray(cached) && cached.every((n) => typeof n?.id === "number" && typeof n.name === "string") ? (cached as T[]) : null
}

/**
 * Has what `pack` returns kept beside the list, for the next page to start from.
 * Of the nodes `open` says any visitor may see, as the list is, and gone when the
 * list is; null for nothing worth keeping. What says nothing of any node is kept
 * without a list too, and of a closed page: `always`.
 */
export function keepWithList(key: string, pack: Pack, how: Keep = "tab") {
  besides.set(key, { pack, how })
}

/** Keeps it, as the page is left. */
export function recordKept() {
  const nodes = isClosed() ? undefined : (nodesSnapshot?.nodes as Node[] | undefined)
  const open = new Set(nodes?.filter(isOpen).map((n) => n.id))
  for (const [key, { pack, how }] of besides) if (nodes || how === "always") keepAt(key, pack((id) => open.has(id)))
}

/** Whether anything of node `id` may be kept: until there is a list to say so, it may, and goes with the page if not. */
export const mayKeep = (id: number) =>
  !isClosed() && !cleared && (!nodesSnapshot || (nodesSnapshot.nodes as Node[]).some((n) => n.id === id && isOpen(n)))

/** What an earlier page kept under `key`. Whoever reads it checks its shape: another version may have written it. */
export const readKept = (key: string) => readKeptAt<unknown>(key)

/** Registers the root unmount callback from `src/main.tsx`. */
export function registerHomeUnmount(fn: () => void) {
  unmountHome = fn
}

/**
 * Fetches `/admin/nodes` in the background, caches its stylesheet text in
 * memory (avoiding unused `<link rel="preload">` console warnings), and
 * preloads its hashed entry module while the visitor is still on the status page.
 */
export function preloadAdmin() {
  if (preloaded || typeof document === "undefined") return
  preloaded = true
  void fetch("/admin/nodes", { credentials: "same-origin" })
    .then(async (res) => {
      if (!res.ok || !res.headers.get("content-type")?.includes("text/html")) return
      const doc = new DOMParser().parseFromString(await res.text(), "text/html")
      const cssHref = doc.querySelector('link[rel="stylesheet"][href^="/admin/assets/"]')?.getAttribute("href")
      const jsSrc = doc.querySelector('script[type="module"][src^="/admin/assets/"]')?.getAttribute("src")
      if (!cssHref || !jsSrc) return
      const nextShell: AdminShell = {
        cssHref,
        cssText: "",
        jsSrc,
        iconHref: doc.querySelector('link[rel="icon"]')?.getAttribute("href") ?? "/admin/favicon.svg",
        title: doc.title || "Monitor 后台",
      }
      shell = nextShell
      const jsHint = document.createElement("link")
      jsHint.rel = "modulepreload"
      jsHint.crossOrigin = "anonymous"
      jsHint.href = jsSrc
      document.head.append(jsHint)
      void fetch(cssHref, { credentials: "same-origin" })
        .then((cssRes) => (cssRes.ok ? cssRes.text() : ""))
        .then((text) => {
          if (text) nextShell.cssText = text
        })
        .catch(() => {})
    })
    .catch(() => {})
}

function loadAdminCss(target: AdminShell): Promise<HTMLElement> {
  if (target.cssText) {
    const style = document.createElement("style")
    style.dataset.adminCss = ""
    style.textContent = target.cssText
    document.head.append(style)
    return Promise.resolve(style)
  }
  return new Promise((resolve) => {
    const link = document.createElement("link")
    link.rel = "stylesheet"
    link.crossOrigin = "anonymous"
    link.href = target.cssHref
    const timer = setTimeout(() => resolve(link), 1500)
    const done = () => {
      clearTimeout(timer)
      resolve(link)
    }
    link.onload = done
    link.onerror = done
    document.head.append(link)
  })
}

/** While the panel mounts in the page: its first look at both is what the page had, and what it changes is no longer kept here. */
export function installFetchSnapshot(): () => void {
  const realFetch = window.fetch.bind(window)
  let usedMe = !meSnapshot
  // A hub whose list does not say whose it is: the panel asks for its own.
  let usedNodes = typeof nodesSnapshot?.admin !== "boolean"

  const timer = setTimeout(() => {
    usedMe = true
    usedNodes = true
  }, 1500)

  const wrapped: typeof window.fetch = (input, init) => {
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase()
    const rawUrl = typeof input === "string" ? input : input instanceof Request ? input.url : String(input)
    let pathname = ""
    try {
      pathname = new URL(rawUrl, location.href).pathname
    } catch {
      pathname = rawUrl
    }
    if (method === "GET") {
      if (!usedMe && meSnapshot && pathname === "/api/me") {
        usedMe = true
        return Promise.resolve(
          new Response(JSON.stringify(meSnapshot), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        )
      }
      if (!usedNodes && nodesSnapshot && pathname === "/api/nodes") {
        usedNodes = true
        return Promise.resolve(
          new Response(JSON.stringify(nodesSnapshot), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        )
      }
    } else {
      if (pathname === "/api/auth/logout" || pathname === "/api/logout" || pathname === "/api/auth/login" || pathname === "/api/settings") {
        clearSnapshots()
      } else if (pathname === "/api/nodes" || pathname.startsWith("/api/nodes/")) {
        clearSnapshots(true)
      } else if (pathname === "/api/themes/inkpond/config") {
        clearThemeCache()
      } else if (pathname === "/api/db/restore") {
        clearSnapshots()
        clearThemeCache()
      }
    }
    return realFetch(input, init)
  }
  window.fetch = wrapped
  return () => {
    clearTimeout(timer)
    if (window.fetch === wrapped) window.fetch = realFetch
  }
}

function waitForAdminPaint(rootEl: HTMLElement): Promise<void> {
  if (rootEl.querySelector("header, form, [role='alert']")) return Promise.resolve()
  return new Promise((resolve) => {
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      observer.disconnect()
      clearTimeout(timer)
      resolve()
    }
    const observer = new MutationObserver(() => {
      if (rootEl.querySelector("header, form, [role='alert']")) finish()
    })
    observer.observe(rootEl, { childList: true, subtree: true })
    const timer = setTimeout(finish, 120)
  })
}

function syncAdminThemeClass() {
  let saved: string | null = null
  try {
    saved = localStorage.getItem("theme")
  } catch {
    // Storage may be disabled; system preference stands.
  }
  const dark = saved ? saved === "dark" : matchMedia("(prefers-color-scheme: dark)").matches
  document.documentElement.classList.remove("wraith", "palette-fade")
  document.documentElement.classList.toggle("dark", dark)
}

/**
 * On `pageswap`: leaves for the panel, where it loads for itself, without the
 * fade between pages (index.css, `@view-transition`). The panel has none, so
 * Chrome calls it off either way, but reports it as an error on the page.
 */
export function leaveAtOnce(e: Event) {
  const { viewTransition: fade, activation } = e as PageSwapEvent
  if (!fade || !new URL(activation?.entry.url ?? "", location.href).pathname.startsWith("/admin")) return
  for (const end of [fade.ready, fade.updateCallbackDone, fade.finished]) end.catch(() => {})
  fade.skipTransition()
}

/**
 * Transitions in-place to the preloaded admin SPA (`/admin/nodes`) inside a
 * single view transition so there is no white flash or loading screen.
 */
export function openAdmin(e: ClickLike) {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
  if (!shell || !unmountHome || transitioning) return
  e.preventDefault()
  transitioning = true

  const target = shell
  const unmount = unmountHome
  // Keep `@view-transition { navigation: auto; }` active inside `/admin/` so
  // clicking "状态面板" (`<a href="/">`) transitions smoothly back to `/`.
  const vtStyle = document.createElement("style")
  vtStyle.textContent =
    "@view-transition{navigation:auto;}" +
    "@keyframes admin-vt-in{from{opacity:0}}" +
    "::view-transition-old(root),::view-transition-new(root){mix-blend-mode:normal}" +
    "::view-transition-old(root){animation:none}" +
    "::view-transition-new(root){animation:admin-vt-in 180ms cubic-bezier(0.22,1,0.36,1) both}" +
    "@media(prefers-reduced-motion:reduce){::view-transition-old(root),::view-transition-new(root){animation-duration:0.01ms}}"

  const handoff = async () => {
    const restoreFetch = installFetchSnapshot()
    try {
      const adminCss = await loadAdminCss(target)
      syncAdminThemeClass()
      for (const el of document.querySelectorAll('head style, head link[rel="stylesheet"]')) {
        if (el !== adminCss) el.remove()
      }
      document.head.append(vtStyle)
      // The panel's colours now, though the root's classes may be as they were.
      tint()
      history.pushState({}, "", "/admin/nodes")
      // The panel leaves its way back to the browser; the status page does not (App.tsx).
      history.scrollRestoration = "auto"
      addEventListener(
        "popstate",
        () => {
          if (!location.pathname.startsWith("/admin")) location.reload()
        },
        { capture: true },
      )
      document.title = target.title
      const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
      if (icon) icon.href = target.iconHref
      unmount()
      await import(/* @vite-ignore */ target.jsSrc)
      const rootEl = document.getElementById("root")
      if (rootEl) await waitForAdminPaint(rootEl)
    } catch {
      vtStyle.remove()
      restoreFetch()
      transitioning = false
      location.href = "/admin/nodes"
    }
  }

  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches
  if (!reduced && typeof document.startViewTransition === "function") {
    try {
      const swap = document.startViewTransition(handoff)
      void swap.ready.catch(() => {})
      void swap.updateCallbackDone.catch(() => {})
      void swap.finished.catch(() => {})
    } catch {
      void handoff()
    }
  } else {
    void handoff()
  }
}
