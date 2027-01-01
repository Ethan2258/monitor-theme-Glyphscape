import { createHash } from "node:crypto"
import https from "node:https"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { defineConfig, type Plugin } from "vite"
import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"

/**
 * `npm run demo`: a hub that lives in the page. scripts/dev-hub.js is the
 * stand-in the theme site previews every theme against -- thirty generated
 * nodes, among them an offline one, one that has not reported yet, expired and
 * expiring plans, several currencies and a very long name -- answering /api and
 * the WebSocket without a request leaving the browser. scripts/dev-demo.js adds
 * what it lacks for trying the theme out: settings, and a way to reach a state
 * from the address. Both run ahead of the theme's own scripts.
 *
 * Development server only; nothing of either is in a build.
 */
function demoHub(): Plugin {
  const scripts = { "/@demo-hub.js": "/scripts/dev-hub.js", "/@demo-tools.js": "/scripts/dev-demo.js" }
  return {
    name: "inkpond-demo-hub",
    apply: "serve",
    configureServer(server) {
      for (const [path, file] of Object.entries(scripts)) {
        server.middlewares.use(path, (_req, res) => {
          res.setHeader("content-type", "text/javascript; charset=utf-8")
          res.end(readFileSync(import.meta.dirname + file))
        })
      }
    },
    transformIndexHtml: () =>
      Object.keys(scripts).map((src) => ({ tag: "script", attrs: { src }, injectTo: "head-prepend" as const })),
  }
}

/**
 * The country flags: `JP.svg`, copied out of country-flag-icons into the build
 * and served from it in development. A flag is fetched only when a node of that
 * country is on the page. With hashed names, the bundle had to carry every
 * flag's address, 19 kB for 265 of them; this way it carries only which codes
 * exist and the folder they are in (`virtual:flag-codes`), and the address
 * follows from the code.
 *
 * The folder has the hash instead, and is under `assets/`, which a hub lets the
 * browser keep for good: beside it, every flag was asked after on every visit.
 */
function flags(): Plugin {
  const dir = import.meta.dirname + "/node_modules/country-flag-icons/3x2"
  const files = () => readdirSync(dir).filter((f) => /^[A-Z0-9-]+\.svg$/.test(f))
  let folder = "flags"
  return {
    name: "inkpond-flags",
    configResolved({ command }) {
      if (command !== "build") return
      const hash = createHash("sha256")
      for (const f of files()) hash.update(f).update(readFileSync(`${dir}/${f}`))
      folder = `assets/flags-${hash.digest("hex").slice(0, 8)}`
    },
    resolveId: (id) => (id === "virtual:flag-codes" ? "\0virtual:flag-codes" : undefined),
    load(id) {
      if (id !== "\0virtual:flag-codes") return
      return `export const FOLDER = ${JSON.stringify(`/${folder}`)}
export default ${JSON.stringify(files().map((f) => f.slice(0, -4)).join(" "))}`
    },
    configureServer(server) {
      server.middlewares.use("/flags", (req, res, next) => {
        const name = req.url?.slice(1).split("?")[0] ?? ""
        if (!/^[A-Z0-9-]+\.svg$/.test(name) || !existsSync(`${dir}/${name}`)) return next()
        res.setHeader("content-type", "image/svg+xml")
        res.end(readFileSync(`${dir}/${name}`))
      })
    },
    generateBundle() {
      for (const f of files()) this.emitFile({ type: "asset", fileName: `${folder}/${f}`, source: readFileSync(`${dir}/${f}`) })
    },
  }
}

const built = (files: object | undefined, name: RegExp) => {
  const file = Object.keys(files ?? {}).find((f) => name.test(f))
  if (!file) throw new Error(`构建结果里没有 ${name}`)
  return `/${file}`
}

/**
 * src/boot.js, which picks the palette ahead of the first paint, under a name
 * with its hash. The page waits for it, and at a fixed address beside `assets/`
 * it was asked after on every visit: a round trip with nothing on screen.
 */
function boot(): Plugin {
  const path = "/src/boot.js"
  return {
    name: "inkpond-boot",
    apply: "build",
    buildStart() {
      this.emitFile({ type: "asset", name: "boot.js", source: readFileSync(import.meta.dirname + path) })
    },
    transformIndexHtml: { order: "post", handler: (html, ctx) => html.replace(path, built(ctx.bundle, /^assets\/boot-.+\.js$/)) },
  }
}

/**
 * What the page is certain to need, asked for by the page itself rather than
 * found out about once the entry script has downloaded, run and rendered.
 *
 * The figures' Latin face, or the overview's large ones appear in the fallback
 * monospace and jump when Geist Mono lands; only the Latin subset, as digits,
 * units and node names are what the page sets in it. The three answers it is
 * made of, which a request of the same address then takes up (lib/api.ts). And
 * the globe and the distributions' logos, behind what the first paint is of.
 */
function preload(): Plugin {
  const { short } = JSON.parse(readFileSync(import.meta.dirname + "/theme.json", "utf8")) as { short: string }
  return {
    name: "inkpond-preload",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(_html, ctx) {
        const link = (attrs: Record<string, string>) => ({ tag: "link", attrs, injectTo: "head" as const })
        return [
          link({ rel: "preload", as: "font", type: "font/woff2", href: built(ctx.bundle, /^assets\/geist-mono-latin-wght-normal-.+\.woff2$/), crossorigin: "" }),
          // Without `crossorigin`: with it, Safari never takes them up.
          ...["nodes", "me", `themes/${short}/config`].map((path) => link({ rel: "preload", as: "fetch", href: `/api/${path}` })),
          ...[/^assets\/Globe-.+\.js$/, /^assets\/OsIcon-.+\.js$/].map((file) => link({ rel: "modulepreload", href: built(ctx.bundle, file), fetchpriority: "low", crossorigin: "" })),
        ]
      },
    },
  }
}

/**
 * What went into the entry script for nothing, 3 kB of it: the settings' labels and
 * help, which theme.json holds for the panel, and Vite's own loader of the styles a
 * chunk brings along, as none here does.
 */
function slim(): Plugin {
  return {
    name: "inkpond-slim",
    apply: "build",
    enforce: "pre",
    transform(code, id) {
      if (id.endsWith("/theme.json")) {
        type Field = { label: string; help?: string; options?: { value: string }[] }
        const { short, config } = JSON.parse(code) as { short: string; config: Field[] }
        return JSON.stringify({ short, config: config.map(({ label: _label, help: _help, options, ...field }) => ({ ...field, options: options?.map(({ value }) => ({ value })) })) })
      }
      // The second since Vite 8.4.6, for an import that takes one thing out of its file: that comes wrapped, so as not to be awaited itself.
      if (id === "\0vite/preload-helper.js") return "export const __vitePreload = (load) => load()\nexport const __vitePreloadThunk = (load) => load().then((thunk) => thunk?.())"
    },
    generateBundle(_options, bundle) {
      for (const file of Object.values(bundle)) {
        if (file.type === "chunk" && !file.isEntry && file.viteMetadata?.importedCss.size) this.error(`${file.fileName} 带有自己的样式，要靠 Vite 的预载代码先取到`)
      }
    },
  }
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), flags(), boot(), preload(), slim(), mode === "demo" && demoHub()],
  // import.meta.dirname rather than new URL(...).pathname: the latter is
  // URL-encoded, so a checkout under a path containing a space or a non-ASCII
  // name resolves to %20 and the alias silently points nowhere.
  resolve: { alias: { "@": import.meta.dirname + "/src" } },
  build: {
    chunkSizeWarningLimit: 900,
    // A browser that does not know `modulepreload`, Safari before 17, fetches those files a moment later.
    modulePreload: { polyfill: false },
    // Flags stay files. Vite would inline every one under 4 KiB -- all of them --
    // as a data URL, and because the page imports the whole set, all of them
    // would ship in the entry chunk whichever flags a hub's nodes need.
  },
  // A theme reads public data only, so any hub with its status page open can
  // serve as the source: MONITOR_HUB=https://hub.example.com npm run dev.
  // changeOrigin sends that hub its own name as Host, which the proxy or CDN in
  // front of it routes by.
  // Behind an HTTP proxy (https_proxy and the like), the requests go through it,
  // as everything else on the machine does; the agent reads those variables.
  server: {
    proxy: {
      "/api": {
        target: process.env.MONITOR_HUB || "http://127.0.0.1:9911",
        changeOrigin: true,
        ws: true,
        ...(process.env.MONITOR_HUB?.startsWith("https:") && (process.env.https_proxy || process.env.HTTPS_PROXY)
          ? { agent: new https.Agent({ proxyEnv: process.env } as https.AgentOptions) }
          : {}),
      },
    },
  },
}))
