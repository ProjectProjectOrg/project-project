import path from "node:path"
import { fileURLToPath } from "node:url"

import { paraglideVitePlugin } from "@inlang/paraglide-js"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, type Plugin } from "vite"

const __dirname = path.dirname(fileURLToPath(import.meta.url))

const messagesDir = path.resolve(__dirname, ".cache/paraglide/mcp-card")

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

const inlineIntoHtml = {
  name: "inline-into-html",
  enforce: "post",
  generateBundle(_, bundle) {
    for (const page of Object.values(bundle)) {
      if (page.type !== "asset" || !page.fileName.endsWith(".html")) continue
      let html = String(page.source)
      for (const [name, file] of Object.entries(bundle)) {
        if (file.type === "chunk") {
          html = html.replace(
            new RegExp(`<script[^>]*src="[^"]*${escape(name)}"[^>]*></script>`),
            () => `<script type="module">${file.code}</script>`
          )
          delete bundle[name]
        } else if (name.endsWith(".css")) {
          const css = String(file.source).replace(/@font-face\{[^}]*\}/g, "")
          html = html.replace(
            new RegExp(`<link[^>]*href="[^"]*${escape(name)}"[^>]*>`),
            () => `<style>${css}</style>`
          )
          delete bundle[name]
        } else if (/\.woff2?$/.test(name)) {
          delete bundle[name]
        }
      }
      page.source = html
    }
  }
} satisfies Plugin

export default defineConfig({
  root: __dirname,
  base: "./",
  publicDir: false,
  resolve: {
    alias: [
      { find: "@/paraglide", replacement: messagesDir },
      { find: "@", replacement: path.resolve(__dirname, "src") }
    ]
  },
  build: {
    outDir: "dist/mcp-card",
    cssCodeSplit: false,
    modulePreload: false,
    assetsInlineLimit: (file) => !/\.woff2?$/.test(file),
    rolldownOptions: {
      input: path.resolve(__dirname, "tickets.html"),
      treeshake: { manualPureFunctions: ["icon"] },
      output: { codeSplitting: false }
    }
  },
  plugins: [
    react({ compiler: { target: "19" } }),
    tailwindcss(),
    paraglideVitePlugin({
      project: path.resolve(__dirname, "project.inlang"),
      outdir: messagesDir,
      strategy: ["preferredLanguage", "baseLocale"]
    }),
    inlineIntoHtml
  ]
})
