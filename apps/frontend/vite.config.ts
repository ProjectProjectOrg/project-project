import path from "node:path"
import { fileURLToPath } from "node:url"

import { paraglideVitePlugin } from "@inlang/paraglide-js"
import tailwindcss from "@tailwindcss/vite"
import { tanstackRouter } from "@tanstack/router-plugin/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, type Plugin, type Rolldown } from "vite"

const __dirname = path.dirname(fileURLToPath(import.meta.url))

const packages = (names: ReadonlyArray<string>) =>
  new RegExp(
    `[\\\\/]node_modules[\\\\/](?:${names.map((name) => name.replace("/", "[\\\\/]")).join("|")})[\\\\/]`
  )

const isLibraryScript = (id: string) =>
  /[\\/]node_modules[\\/]/.test(id) && !/\.css(?:$|\?)/.test(id)

const reaches = (pattern: RegExp, edges: "importedIds" | "importers") => {
  const memo = new Map<string, boolean>()
  return (root: string, context: Rolldown.ChunkingContext) => {
    const known = memo.get(root)
    if (known !== undefined) return known
    const seen = new Set([root])
    const stack = [root]
    for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
      if (pattern.test(id) || memo.get(id) === true) {
        memo.set(root, true)
        return true
      }
      for (const next of context.getModuleInfo(id)?.[edges] ?? []) {
        if (seen.has(next) || memo.get(next) === false) continue
        seen.add(next)
        stack.push(next)
      }
    }
    for (const id of seen) memo.set(id, false)
    return false
  }
}

const reachesLexical = reaches(
  /[\\/]node_modules[\\/](?:lexical|@lexical)[\\/]|[\\/]ui[\\/]src[\\/]editor[\\/]lexical/,
  "importedIds"
)
const reachesMarkdown = reaches(
  /[\\/]node_modules[\\/](?:react-markdown|unified|remark-[^\\/]+|micromark[^\\/]*|mdast-[^\\/]+)[\\/]|[\\/]ui[\\/]src[\\/]editor[\\/]markdown/,
  "importedIds"
)
const reachesIsolated = reaches(
  packages(["pdfjs-dist", "@pierre/highlights"]),
  "importedIds"
)

const routeTier = (
  name: string,
  layouts: ReadonlyArray<string>,
  file: RegExp
) => ({ name, layouts, reachedFrom: reaches(file, "importers") })

const routeTiers = [
  routeTier(
    "public",
    [],
    /[\\/]src[\\/]routes[\\/](?!_authed[\\/])[^?]+\?tsr-split/
  ),
  routeTier("authed", [], /[\\/]routes[\\/]_authed[\\/]route\.tsx\?tsr-split/),
  routeTier(
    "org",
    ["authed"],
    /[\\/]_authed[\\/]orgs[\\/]\$orgSlug[\\/]route\.tsx\?tsr-split/
  ),
  routeTier(
    "inbox",
    ["authed", "org"],
    /[\\/]_authed[\\/]orgs[\\/]\$orgSlug[\\/]inbox\.tsx\?tsr-split/
  ),
  routeTier(
    "dashboard",
    ["authed", "org"],
    /[\\/]_authed[\\/]orgs[\\/]\$orgSlug[\\/]my-tickets\.tsx\?tsr-split/
  ),
  routeTier(
    "project",
    ["authed", "org"],
    /[\\/]_authed[\\/]orgs[\\/]\$orgSlug[\\/]projects[\\/]\$slug[\\/](?:_projectHeader[\\/])?(?:route|index)\.tsx\?tsr-split/
  ),
  routeTier(
    "ticket",
    ["authed", "org", "project"],
    /[\\/]_authed[\\/]orgs[\\/]\$orgSlug[\\/]projects[\\/]\$slug[\\/]tickets[\\/]\$id\.tsx\?tsr-split/
  ),
  routeTier(
    "sprint",
    ["authed", "org", "project"],
    /[\\/]_authed[\\/]orgs[\\/]\$orgSlug[\\/]projects[\\/]\$slug[\\/]_projectHeader[\\/]sprints[\\/][^\\/]+\.tsx\?tsr-split/
  )
]

const tierChunk = (id: string, context: Rolldown.ChunkingContext) => {
  const reached = new Set(
    routeTiers.flatMap((route) =>
      route.reachedFrom(id, context) ? [route.name] : []
    )
  )
  const loaded = routeTiers.flatMap((route) =>
    reached.has(route.name) &&
    !route.layouts.some((layout) => reached.has(layout))
      ? [route.name]
      : []
  )
  return loaded.length === 0 ? null : loaded.join("+")
}

const lazyChunk = (id: string, context: Rolldown.ChunkingContext) => {
  if (/[\\/]src[\\/]paraglide[\\/]messages[\\/]/.test(id)) return "messages"
  const tier = tierChunk(id, context)
  if (tier !== null) return isLibraryScript(id) ? `vendor-${tier}` : tier
  if (id.includes("tsr-split") || reachesIsolated(id, context)) return null
  if (reachesLexical(id, context)) return "lexical"
  if (reachesMarkdown(id, context)) return "markdown"
  return "shared"
}

const lazyGroup = (
  accepts: (chunk: string) => boolean,
  options: Readonly<Partial<Rolldown.CodeSplittingGroup>>
) => ({
  ...options,
  name: (id: string, context: Rolldown.ChunkingContext) => {
    const chunk = lazyChunk(id, context)
    return chunk !== null && accepts(chunk) ? chunk : null
  }
})

const entriesAwareChunks = ["messages", "shared", "markdown", "lexical"]

const chunkGroups = [
  { name: "vendor-react", test: packages(["react", "react-dom", "scheduler"]) },
  {
    name: "vendor-router",
    test: packages([
      "@tanstack/react-router",
      "@tanstack/router-core",
      "@tanstack/history",
      "@tanstack/store",
      "@tanstack/react-store"
    ])
  },
  { name: "vendor-effect", test: packages(["effect", "@effect/atom-react"]) },
  {
    name: "icons",
    test: packages(["@hugeicons/react", "@hugeicons/core-free-icons"])
  },
  { name: "vendor-initial", tags: ["$initial"], test: isLibraryScript },
  { name: "app", tags: ["$initial"] },
  lazyGroup((chunk) => !entriesAwareChunks.includes(chunk), {
    includeDependenciesRecursively: false
  }),
  ...entriesAwareChunks.map((name) =>
    lazyGroup((chunk) => chunk === name, {
      entriesAware: true,
      entriesAwareMergeThreshold: 10 * 1024
    })
  )
] satisfies ReadonlyArray<Rolldown.CodeSplittingGroup>

export default defineConfig(({ mode }) => ({
  root: __dirname,
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src")
    }
  },
  publicDir: path.resolve(__dirname, "src/public"),
  build: {
    chunkImportMap: true,
    rolldownOptions: {
      output: {
        codeSplitting: { groups: chunkGroups },
        chunkFileNames: ({ name }) => `assets/${name.split("~")[0]}-[hash].js`,
        minifyInternalExports: false
      }
    }
  },
  plugins: [
    {
      name: "build-id",
      transformIndexHtml: () =>
        mode === "production"
          ? [
              {
                tag: "meta",
                attrs: { name: "build-id", content: Date.now().toString(36) },
                injectTo: "head"
              }
            ]
          : []
    } satisfies Plugin,
    tanstackRouter({
      target: "react",
      autoCodeSplitting: true,
      routeFileIgnorePattern: mode === "production" ? "^dev\\." : undefined
    }),
    react({ compiler: { target: "19" } }),
    tailwindcss(),
    paraglideVitePlugin({
      project: path.resolve(__dirname, "project.inlang"),
      outdir: path.resolve(__dirname, "src/paraglide")
    })
  ],
  server: {
    port: 5173,
    allowedHosts: process.env.AGENT_PUBLIC_URL
      ? [new URL(process.env.AGENT_PUBLIC_URL).hostname]
      : [],
    proxy: {
      "/api": {
        target:
          process.env.AGENT_API_TARGET ??
          process.env.JIRA_BROWSER_API_TARGET ??
          "http://localhost:3000",
        changeOrigin: true,
        ws: true
      },
      "/mcp": {
        target:
          process.env.AGENT_API_TARGET ??
          process.env.JIRA_BROWSER_API_TARGET ??
          "http://localhost:3000",
        changeOrigin: true
      },
      "/.well-known/": {
        target:
          process.env.AGENT_API_TARGET ??
          process.env.JIRA_BROWSER_API_TARGET ??
          "http://localhost:3000",
        changeOrigin: true
      }
    }
  }
}))
