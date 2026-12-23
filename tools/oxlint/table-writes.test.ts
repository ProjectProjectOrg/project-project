import { expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const plugin = fileURLToPath(new URL("./plugin-workspace.js", import.meta.url))
const pinWrite = `import { sidebarPin } from "@pp/db/schema"\ndb.delete(sidebarPin)\n`

const cases = [
  {
    name: "the owner",
    file: "packages/server-core/src/pins/pinRows.ts",
    source: pinWrite,
    allowed: true
  },
  {
    name: "another folder",
    file: "packages/server-core/src/tickets/TicketMoves.ts",
    source: pinWrite,
    allowed: false
  },
  {
    name: "another folder through a namespace import",
    file: "apps/backend/src/tickets/Handlers.ts",
    source: `import * as schema from "@pp/db/schema"\ndb.update(schema.sidebarPin)\n`,
    allowed: false
  },
  {
    name: "a table nobody owns yet",
    file: "packages/server-core/src/pins/pinRows.ts",
    source: `import { brandNewTable } from "@pp/db/schema"\ndb.insert(brandNewTable)\n`,
    allowed: false
  },
  {
    name: "a test seeding rows",
    file: "packages/server-core/src/tickets/TicketMoves.postgres.test.ts",
    source: pinWrite,
    allowed: true
  }
]

test.each(cases)(
  "table writes from $name: allowed $allowed",
  ({ file, source, allowed }) => {
    const root = mkdtempSync(join(tmpdir(), "projectproject-table-writes-"))
    try {
      const config = join(root, "config.json")
      const target = join(root, file)
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, source)
      writeFileSync(
        config,
        JSON.stringify({
          categories: { correctness: "off" },
          jsPlugins: [{ name: "workspace", specifier: plugin }],
          rules: { "workspace/table-writes": "error" }
        })
      )
      const result = spawnSync(
        process.execPath,
        ["lint", "--no-script", "--config", config, target],
        { cwd: fileURLToPath(new URL("../../", import.meta.url)) }
      )
      expect(result.status).toBe(allowed ? 0 : 1)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }
)
