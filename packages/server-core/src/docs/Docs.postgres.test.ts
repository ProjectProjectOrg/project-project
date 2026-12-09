// @effect-diagnostics-next-line nodeBuiltinImport:off
import { randomUUID } from "node:crypto"
// @effect-diagnostics-next-line nodeBuiltinImport:off
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
// @effect-diagnostics-next-line nodeBuiltinImport:off
import { join } from "node:path"

import * as BunServices from "@effect/platform-bun/BunServices"
import { PgClient } from "@effect/sql-pg"
import { it } from "@effect/vitest"
import { DbLive, migrationsFolder } from "@pp/db"
import { DocConflict, DocPath, ProjectScope } from "@pp/shared"
import { drizzle } from "drizzle-orm/node-postgres"
import { migrate } from "drizzle-orm/node-postgres/migrator"
import * as ConfigProvider from "effect/ConfigProvider"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as Redacted from "effect/Redacted"
import * as Schema from "effect/Schema"
import { Pool } from "pg"
import { afterAll, beforeAll, describe, expect } from "vitest"

import { projectScope } from "../access/testing"
import * as KeyedLock from "../locks/KeyedLock"
import * as Markdown from "../markdown/Markdown"
import * as Docs from "./Docs"

const databaseUrl = process.env.PROJECTPROJECT_TEST_DATABASE_URL
const docPath = Schema.decodeUnknownSync(DocPath)

describe.skipIf(!databaseUrl)("Docs", () => {
  const id = randomUUID()
  const scope = projectScope("member", "pm", {
    userId: id,
    organizationId: id,
    projectId: id,
    orgSlug: id,
    slug: "project"
  })
  const root = mkdtempSync(join(tmpdir(), "projectproject-docs-"))
  const docsDir = join(root, "orgs", id, "projects", "project", "docs")
  let pool: Pool
  let layer: Layer.Layer<Docs.Docs | FileSystem.FileSystem>

  beforeAll(async () => {
    if (!databaseUrl) throw new Error("Test database URL is required")
    const url = new URL(databaseUrl)
    if (
      !["127.0.0.1", "localhost"].includes(url.hostname) ||
      !url.pathname.startsWith("/projectproject_effect_v4_")
    ) {
      throw new Error("Test requires an isolated local database")
    }
    pool = new Pool({ connectionString: databaseUrl })
    await migrate(drizzle({ client: pool }), { migrationsFolder })
    await pool.query(
      'INSERT INTO "user" (id,name,email,created_at,updated_at) VALUES ($1,$1,$2,now(),now())',
      [id, `${id}@example.test`]
    )
    await pool.query(
      "INSERT INTO organization (id,name,slug,created_at) VALUES ($1,$1,$1,now())",
      [id]
    )
    await pool.query(
      "INSERT INTO project_index (id,organization_id,slug,key,name,icon,color,created_by) VALUES ($1,$2,'project','T','Project','folder','#3b82f6',$3)",
      [id, id, id]
    )
    layer = Docs.layer.pipe(
      Layer.provide(KeyedLock.layer),
      Layer.provide(
        DbLive.pipe(
          Layer.provide(PgClient.layer({ url: Redacted.make(databaseUrl) }))
        )
      ),
      Layer.provide(Markdown.layer),
      Layer.provide(
        ConfigProvider.layer(ConfigProvider.fromUnknown({ PROJECTS_DIR: root }))
      ),
      Layer.provideMerge(BunServices.layer),
      Layer.orDie
    )
  })

  afterAll(async () => {
    rmSync(root, { recursive: true, force: true })
    if (!pool) return
    await pool.query("DELETE FROM organization WHERE id = $1", [id])
    await pool.query('DELETE FROM "user" WHERE id = $1', [id])
    await pool.end()
  })

  const run = <A, E>(
    effect: Effect.Effect<
      A,
      E,
      Docs.Docs | FileSystem.FileSystem | ProjectScope
    >
  ) =>
    effect.pipe(
      Effect.provideService(ProjectScope, scope),
      Effect.provide(layer)
    )

  it.effect("stores a new doc as a file whose frontmatter is only its id", () =>
    run(
      Effect.gen(function* () {
        const docs = yield* Docs.Docs
        const fs = yield* FileSystem.FileSystem
        const created = yield* docs.create({
          path: docPath("Guides/Getting started"),
          content: "# Hello\n"
        })
        const file = yield* fs.readFileString(
          join(docsDir, "Guides", "Getting started.md")
        )
        expect(file).toBe(`---\nid: ${created.id}\n---\n# Hello\n`)
        expect(yield* docs.get(created.id)).toEqual(created)
      })
    )
  )

  it.effect("rejects a save made from an older revision", () =>
    run(
      Effect.gen(function* () {
        const docs = yield* Docs.Docs
        const created = yield* docs.create({
          path: docPath("stale"),
          content: "one"
        })
        const saved = yield* docs.update(created.id, {
          content: "two",
          revision: created.revision
        })
        const rejected = yield* Effect.flip(
          docs.update(created.id, {
            content: "three",
            revision: created.revision
          })
        )
        expect(rejected).toEqual(new DocConflict({ kind: "stale" }))
        expect((yield* docs.get(created.id)).content).toBe(saved.content)
      })
    )
  )

  it.effect("rejects a name taken by a doc or folder in any letter case", () =>
    run(
      Effect.gen(function* () {
        const docs = yield* Docs.Docs
        yield* docs.create({ path: docPath("Taken/Name"), content: "" })
        const taken = new DocConflict({ kind: "path_taken" })
        expect(
          yield* Effect.flip(
            docs.create({ path: docPath("taken/name"), content: "" })
          )
        ).toEqual(taken)
        expect(
          yield* Effect.flip(
            docs.create({ path: docPath("Taken"), content: "" })
          )
        ).toEqual(taken)
        expect(
          yield* Effect.flip(docs.createFolder({ path: docPath("Taken/Name") }))
        ).toEqual(taken)
      })
    )
  )

  it.effect("keeps a doc's id when it is renamed or its folder moves", () =>
    run(
      Effect.gen(function* () {
        const docs = yield* Docs.Docs
        const fs = yield* FileSystem.FileSystem
        const created = yield* docs.create({
          path: docPath("Old/note"),
          content: "body"
        })
        yield* docs.move(created.id, { path: docPath("Old/renamed") })
        yield* docs.moveFolder({ from: docPath("Old"), to: docPath("New") })
        const moved = yield* docs.get(created.id)
        expect(moved.path).toBe("New/renamed")
        expect(moved.content).toBe(created.content)
        expect(yield* fs.exists(join(docsDir, "Old"))).toBe(false)
        const tree = yield* docs.list()
        expect(tree.folders).toContain("New")
        expect(tree.folders).not.toContain("Old")
      })
    )
  )

  it.effect("refuses to move a folder into itself", () =>
    run(
      Effect.gen(function* () {
        const docs = yield* Docs.Docs
        yield* docs.createFolder({ path: docPath("Parent/Child") })
        expect(
          yield* Effect.flip(
            docs.moveFolder({
              from: docPath("Parent"),
              to: docPath("Parent/Child/Parent")
            })
          )
        ).toEqual(new DocConflict({ kind: "into_itself" }))
      })
    )
  )

  it.effect("deletes a folder with everything in it", () =>
    run(
      Effect.gen(function* () {
        const docs = yield* Docs.Docs
        const fs = yield* FileSystem.FileSystem
        const created = yield* docs.create({
          path: docPath("Doomed/Inner/doc"),
          content: ""
        })
        yield* docs.deleteFolder({ path: docPath("Doomed") })
        expect(yield* fs.exists(join(docsDir, "Doomed"))).toBe(false)
        const tree = yield* docs.list()
        expect(tree.docs.map((doc) => doc.id)).not.toContain(created.id)
        expect(
          tree.folders.filter((folder) => folder.startsWith("Doomed"))
        ).toEqual([])
      })
    )
  )

  it.effect(
    "rebuilds the index from disk, giving ids to docs without one or with a copied one",
    () =>
      run(
        Effect.gen(function* () {
          const docs = yield* Docs.Docs
          const fs = yield* FileSystem.FileSystem
          const original = yield* docs.create({
            path: docPath("Hand/original"),
            content: ""
          })
          const handDir = join(docsDir, "Hand")
          yield* fs.writeFileString(join(handDir, "no id.md"), "# Dropped in\n")
          yield* fs.writeFileString(
            join(handDir, "zz copy.md"),
            `---\nid: ${original.id}\n---\ncopied\n`
          )
          yield* fs.writeFileString(join(handDir, "image.png"), "")
          yield* fs.makeDirectory(join(docsDir, ".git"))
          yield* fs.writeFileString(join(docsDir, ".git", "HEAD.md"), "")

          yield* docs.rebuildIndex(scope)

          const tree = yield* docs.list()
          const hand = tree.docs.filter((doc) => doc.path.startsWith("Hand/"))
          expect(hand.map((doc) => doc.path)).toEqual([
            "Hand/no id",
            "Hand/original",
            "Hand/zz copy"
          ])
          expect(new Set(hand.map((doc) => doc.id)).size).toBe(3)
          expect(hand.find((doc) => doc.path === "Hand/original")?.id).toBe(
            original.id
          )
          const dropped = hand.find((doc) => doc.path === "Hand/no id")!
          expect((yield* docs.get(dropped.id)).content).toBe("# Dropped in\n")
          expect(tree.folders.some((folder) => folder.startsWith("."))).toBe(
            false
          )
        })
      )
  )
})
