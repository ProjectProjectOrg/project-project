import { fileURLToPath } from "node:url"

import { defineConfig } from "vitest/config"

const source = (path: string) => fileURLToPath(new URL(path, import.meta.url))

export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^@pp\/shared\/tickets\/testing$/,
        replacement: source("./packages/shared/src/tickets/testing.ts")
      },
      {
        find: /^@pp\/shared$/,
        replacement: source("./packages/shared/src/index.ts")
      },
      { find: /^@\//, replacement: source("./apps/frontend/src/") }
    ]
  },
  test: { include: ["oracles/**/*.oracle.ts"] }
})
