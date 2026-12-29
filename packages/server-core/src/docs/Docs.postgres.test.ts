// @effect-diagnostics-next-line nodeBuiltinImport:off
import { randomUUID } from "node:crypto"
// @effect-diagnostics-next-line nodeBuiltinImport:off
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
// @effect-diagnostics-next-line nodeBuiltinImport:off
import { join } from "node:path"

import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import * as BunServices from "@effect/platform-bun/BunServices"
import { PgClient } from "@effect/sql-pg"
import { it } from "@effect/vitest"
import { DbLive, migrationsFolder } from "@pp/db"
import { CurrentUser, DocConflict, DocId } from "@pp/shared"
import { drizzle } from "drizzle-orm/node-postgres"
import { migrate } from "drizzle-orm/node-postgres/migrator"
import * as ConfigProvider from "effect/ConfigProvider"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as Redacted from "effect/Redacted"
import * as Schema from "effect/Schema"
import * as TestClock from "effect/testing/TestClock"
import { Pool } from "pg"
import { ulid } from "ulid"
import { afterAll, beforeAll, describe, expect } from "vitest"

import { projectDocAccess } from "../access/docAccess"
import { projectScope, testUser } from "../access/testing"
import * as KeyedLock from "../locks/KeyedLock"
import * as Markdown from "../markdown/Markdown"
import * as Docs from "./Docs"

const databaseUrl = process.env.PROJECTPROJECT_TEST_DATABASE_URL
const chosen = Schema.decodeSync(DocId)("chosen01")
const started = Schema.decodeSync(DocId)("started1")

describe.skipIf(!databaseUrl)("Docs", () => {
  const id = randomUUID()
  const scope = projectScope("member", "pm", {
    userId: id,
    organizationId: id,
    projectId: id,
    orgSlug: id,
    slug: "project"
  })
  const access = projectDocAccess(scope)
  const { space } = access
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
      Layer.provideMerge(Layer.merge(BunServices.layer, BunCrypto.layer)),
      Layer.orDie
    )
  })

  afterAll(async () => {
    rmSync(root, { recursive: true, force: true })
    if (!pool) return
    try {
      await pool.query("DELETE FROM organization WHERE id = $1", [id])
      await pool.query('DELETE FROM "user" WHERE id = $1', [id])
    } finally {
      await pool.end()
    }
  })

  const run = <A, E>(
    effect: Effect.Effect<A, E, Docs.Docs | FileSystem.FileSystem | CurrentUser>
  ) =>
    effect.pipe(
      Effect.provideService(CurrentUser, testUser(scope.userId)),
      Effect.provide(layer)
    )

  it.effect(
    "stores a doc in a file named after its title, inside its parent's directory",
    () =>
      run(
        Effect.gen(function* () {
          const docs = yield* Docs.Docs
          const fs = yield* FileSystem.FileSystem
          const guides = yield* docs.create(space, {
            parentId: null,
            title: "Guides",
            content: ""
          })
          const created = yield* docs.create(space, {
            id: started,
            parentId: guides.id,
            title: "Getting started",
            content: "# Hello\n"
          })
          const file = yield* fs.readFileString(
            join(docsDir, "guides", "getting-started.md")
          )
          expect(file).toBe(
            [
              "---",
              `id: ${started}`,
              "title: Getting started",
              `createdBy: ${scope.userId}`,
              "createdAt: '1970-01-01T00:00:00.000Z'",
              "updatedAt: '1970-01-01T00:00:00.000Z'",
              "---",
              "# Hello",
              ""
            ].join("\n")
          )
          expect(yield* docs.get(access, created.id)).toEqual(created)
        })
      )
  )

  it.effect(
    "creates a doc under the id its creator chose, and refuses an id that's taken",
    () =>
      run(
        Effect.gen(function* () {
          const docs = yield* Docs.Docs
          const created = yield* docs.create(space, {
            id: chosen,
            parentId: null,
            title: "Chosen",
            content: ""
          })
          expect(created.id).toBe(chosen)
          const error = yield* Effect.flip(
            docs.create(space, {
              id: chosen,
              parentId: null,
              title: "Again",
              content: ""
            })
          )
          expect(error).toEqual(new DocConflict({ kind: "id_taken" }))
        })
      )
  )

  it.effect(
    "records who created a doc, and when its content last changed",
    () =>
      run(
        Effect.gen(function* () {
          const docs = yield* Docs.Docs
          const created = yield* docs.create(space, {
            parentId: null,
            title: "Changelog",
            content: ""
          })
          const stamps = (doc: typeof created) => ({
            createdBy: doc.createdBy,
            createdAt: doc.createdAt?.getTime(),
            updatedAt: doc.updatedAt?.getTime()
          })
          expect(stamps(created)).toEqual({
            createdBy: scope.userId,
            createdAt: 0,
            updatedAt: 0
          })
          yield* TestClock.adjust("1 hour")
          yield* docs.writeBody(scope, created.id, "Shipped docs\n")
          expect(stamps(yield* docs.get(access, created.id))).toEqual({
            createdBy: scope.userId,
            createdAt: 0,
            updatedAt: 60 * 60 * 1000
          })
        })
      )
  )

  it.effect(
    "a pinned doc is pinned for everyone, in its file, and stays pinned through a rebuild",
    () =>
      run(
        Effect.gen(function* () {
          const docs = yield* Docs.Docs
          const fs = yield* FileSystem.FileSystem
          const created = yield* docs.create(space, {
            parentId: null,
            title: "Handbook",
            content: ""
          })
          yield* docs.pin(space, created.id, { pinned: true })
          expect(
            yield* fs.readFileString(join(docsDir, "handbook.md"))
          ).toContain("pinned: true")
          yield* docs.rebuildIndex(space)
          const pinned = (yield* docs.list([access])).docs.filter(
            (doc) => doc.pinned
          )
          expect(pinned.map((doc) => doc.id)).toEqual([created.id])
        })
      )
  )

  it.effect(
    "finds docs by title and content, title matches first, with a snippet",
    () =>
      run(
        Effect.gen(function* () {
          const docs = yield* Docs.Docs
          const inContent = yield* docs.create(space, {
            parentId: null,
            title: "Release checklist",
            content: "Ship it after the **zebrafish** review.\n"
          })
          const inTitle = yield* docs.create(space, {
            parentId: null,
            title: "Zebrafish notes",
            content: ""
          })
          expect(yield* docs.search([access], { q: "zebrafish" })).toEqual([
            {
              id: inTitle.id,
              title: "Zebrafish notes",
              space: { kind: "project", projectSlug: "project" },
              match: { where: "title" }
            },
            {
              id: inContent.id,
              title: "Release checklist",
              space: { kind: "project", projectSlug: "project" },
              match: {
                where: "content",
                snippet: {
                  text: "Ship it after the zebrafish review.",
                  ranges: [[18, 27]]
                }
              }
            }
          ])
        })
      )
  )

  it.effect(
    "gives siblings whose titles name the same file their own file",
    () =>
      run(
        Effect.gen(function* () {
          const docs = yield* Docs.Docs
          const fs = yield* FileSystem.FileSystem
          yield* docs.create(space, {
            parentId: null,
            title: "Same",
            content: "one"
          })
          yield* docs.create(space, {
            parentId: null,
            title: "same!",
            content: "two"
          })
          expect(
            yield* fs.readFileString(join(docsDir, "same-2.md"))
          ).toContain("two")
        })
      )
  )

  it.effect(
    "renaming a doc renames its file and its children's directory, and every id still resolves",
    () =>
      run(
        Effect.gen(function* () {
          const docs = yield* Docs.Docs
          const fs = yield* FileSystem.FileSystem
          const parent = yield* docs.create(space, {
            parentId: null,
            title: "Old name",
            content: "parent"
          })
          const child = yield* docs.create(space, {
            parentId: parent.id,
            title: "Child",
            content: "child"
          })
          const renamed = yield* docs.rename(space, parent.id, {
            title: "New name"
          })
          expect(renamed.title).toBe("New name")
          expect(yield* fs.exists(join(docsDir, "new-name.md"))).toBe(true)
          expect(yield* fs.exists(join(docsDir, "old-name"))).toBe(false)
          expect((yield* docs.get(access, child.id)).content).toBe("child")
          expect((yield* docs.get(access, parent.id)).content).toBe("parent")
        })
      )
  )

  it.effect("refuses to move a doc under itself or one of its children", () =>
    run(
      Effect.gen(function* () {
        const docs = yield* Docs.Docs
        const outer = yield* docs.create(space, {
          parentId: null,
          title: "Outer",
          content: ""
        })
        const inner = yield* docs.create(space, {
          parentId: outer.id,
          title: "Inner",
          content: ""
        })
        const error = yield* Effect.flip(
          docs.move(space, outer.id, { space, parentId: inner.id })
        )
        expect(error).toEqual(new DocConflict({ kind: "into_itself" }))
      })
    )
  )

  it.effect("refuses to nest a doc more than three levels deep", () =>
    run(
      Effect.gen(function* () {
        const docs = yield* Docs.Docs
        const top = yield* docs.create(space, {
          parentId: null,
          title: "Top",
          content: ""
        })
        const middle = yield* docs.create(space, {
          parentId: top.id,
          title: "Middle",
          content: ""
        })
        const bottom = yield* docs.create(space, {
          parentId: middle.id,
          title: "Bottom",
          content: ""
        })
        const other = yield* docs.create(space, {
          parentId: null,
          title: "Other",
          content: ""
        })
        const tooDeep = new DocConflict({ kind: "too_deep" })
        expect(
          yield* Effect.flip(
            docs.create(space, {
              parentId: bottom.id,
              title: "Below",
              content: ""
            })
          )
        ).toEqual(tooDeep)
        expect(
          yield* Effect.flip(
            docs.move(space, top.id, { space, parentId: other.id })
          )
        ).toEqual(tooDeep)
      })
    )
  )

  it.effect(
    "renames a doc in a tree already deeper than the limit, but won't move it deeper",
    () =>
      run(
        Effect.gen(function* () {
          const docs = yield* Docs.Docs
          const fs = yield* FileSystem.FileSystem
          const outer = yield* docs.create(space, {
            parentId: null,
            title: "Deep outer",
            content: ""
          })
          const top = yield* docs.create(space, {
            parentId: null,
            title: "Deep top",
            content: ""
          })
          const middle = yield* docs.create(space, {
            parentId: top.id,
            title: "Deep middle",
            content: ""
          })
          yield* docs.create(space, {
            parentId: middle.id,
            title: "Deep bottom",
            content: ""
          })
          // Four deep, as a tree from before the limit (or edited by hand)
          // can be: outer / top / middle / bottom.
          yield* fs.makeDirectory(join(docsDir, "deep-outer"), {
            recursive: true
          })
          yield* fs.rename(
            join(docsDir, "deep-top.md"),
            join(docsDir, "deep-outer", "deep-top.md")
          )
          yield* fs.rename(
            join(docsDir, "deep-top"),
            join(docsDir, "deep-outer", "deep-top")
          )
          yield* docs.rebuildIndex(space)

          const renamed = yield* docs.rename(space, top.id, {
            title: "Deep renamed"
          })
          expect(renamed.title).toBe("Deep renamed")
          const other = yield* docs.create(space, {
            parentId: null,
            title: "Deep other",
            content: ""
          })
          expect(
            yield* Effect.flip(
              docs.move(space, outer.id, { space, parentId: other.id })
            )
          ).toEqual(new DocConflict({ kind: "too_deep" }))
        })
      )
  )

  it.effect("never overwrites a file that isn't in the index when moving", () =>
    run(
      Effect.gen(function* () {
        const docs = yield* Docs.Docs
        const fs = yield* FileSystem.FileSystem
        const target = yield* docs.create(space, {
          parentId: null,
          title: "Target",
          content: ""
        })
        const moving = yield* docs.create(space, {
          parentId: null,
          title: "Moving",
          content: "moved"
        })
        yield* fs.makeDirectory(join(docsDir, "target"))
        yield* fs.writeFileString(join(docsDir, "target", "moving.md"), "hand")
        yield* docs.move(space, moving.id, { space, parentId: target.id })
        expect(
          yield* fs.readFileString(join(docsDir, "target", "moving.md"))
        ).toBe("hand")
        expect((yield* docs.get(access, moving.id)).content).toBe("moved")
      })
    )
  )

  it.effect("deleting a doc deletes its children", () =>
    run(
      Effect.gen(function* () {
        const docs = yield* Docs.Docs
        const parent = yield* docs.create(space, {
          parentId: null,
          title: "Doomed",
          content: ""
        })
        const child = yield* docs.create(space, {
          parentId: parent.id,
          title: "Doomed child",
          content: ""
        })
        yield* docs.remove(space, parent.id)
        const ids = (yield* docs.list([access])).docs.map((doc) => doc.id)
        expect(ids).not.toContain(parent.id)
        expect(ids).not.toContain(child.id)
      })
    )
  )

  it.effect(
    "never names a doc after a file that differs only by case and isn't in the index",
    () =>
      run(
        Effect.gen(function* () {
          const docs = yield* Docs.Docs
          const fs = yield* FileSystem.FileSystem
          yield* fs.makeDirectory(docsDir, { recursive: true })
          yield* fs.writeFileString(join(docsDir, "Casing.md"), "hand")
          const created = yield* docs.create(space, {
            parentId: null,
            title: "Casing",
            content: "made"
          })
          yield* docs.rebuildIndex(space)
          expect((yield* docs.get(access, created.id)).content).toBe("made")
        })
      )
  )

  it.effect("deleting a doc keeps files in its folder that aren't docs", () =>
    run(
      Effect.gen(function* () {
        const docs = yield* Docs.Docs
        const fs = yield* FileSystem.FileSystem
        const parent = yield* docs.create(space, {
          parentId: null,
          title: "Pictures",
          content: ""
        })
        yield* docs.create(space, {
          parentId: parent.id,
          title: "Pictures child",
          content: ""
        })
        yield* fs.writeFileString(
          join(docsDir, "pictures", "diagram.png"),
          "png"
        )
        yield* docs.remove(space, parent.id)
        expect(
          yield* fs.readFileString(join(docsDir, "pictures", "diagram.png"))
        ).toBe("png")
        expect(yield* fs.exists(join(docsDir, "pictures.md"))).toBe(false)
        expect(
          yield* fs.exists(join(docsDir, "pictures", "pictures-child.md"))
        ).toBe(false)
      })
    )
  )

  it.effect(
    "rebuilding gives hand-added files and folders an id and a title, and keeps a copied id with its original",
    () =>
      run(
        Effect.gen(function* () {
          const docs = yield* Docs.Docs
          const fs = yield* FileSystem.FileSystem
          const original = yield* docs.create(space, {
            parentId: null,
            title: "Original",
            content: ""
          })
          yield* fs.makeDirectory(join(docsDir, "hand-made"))
          yield* fs.writeFileString(
            join(docsDir, "hand-made", "dropped_in.md"),
            "# Dropped in\n"
          )
          yield* fs.writeFileString(
            join(docsDir, "aa-copy.md"),
            `---\nid: ${original.id}\n---\ncopied\n`
          )
          yield* fs.makeDirectory(join(docsDir, ".git"))
          yield* fs.writeFileString(join(docsDir, ".git", "HEAD.md"), "")

          yield* docs.rebuildIndex(space)

          const tree = (yield* docs.list([access])).docs
          const folder = tree.find((doc) => doc.title === "Hand made")!
          const dropped = tree.find((doc) => doc.title === "Dropped in")!
          const copy = tree.find((doc) => doc.title === "Aa copy")!
          expect(dropped.parentId).toBe(folder.id)
          expect((yield* docs.get(access, dropped.id)).content).toBe(
            "# Dropped in"
          )
          expect(tree.find((doc) => doc.title === "Original")?.id).toBe(
            original.id
          )
          expect(copy.id).not.toBe(original.id)
          expect(tree.some((doc) => doc.title === "HEAD")).toBe(false)
        })
      )
  )
  const imageInDoc = Effect.fn(function* () {
    const attachmentId = ulid()
    yield* Effect.promise(() =>
      pool.query(
        "INSERT INTO attachment_index (id, organization_id, org_slug, project_id, object_key, filename, content_type, byte_size, status, orphaned_at, uploaded_by) VALUES ($1, $2, $2, $3, $1, 'shot.png', 'image/png', 1, 'orphaned', now(), $2)",
        [attachmentId, id, id]
      )
    )
    const status = Effect.promise(() =>
      pool.query<{ status: string }>(
        "SELECT status FROM attachment_index WHERE id = $1",
        [attachmentId]
      )
    ).pipe(Effect.map((result) => result.rows[0]?.status))
    return {
      markdown: `![shot](/api/attachments/${id}/${attachmentId})`,
      status
    }
  })

  it.effect(
    "keeps an image live while a doc uses it, and orphans it once the doc drops it",
    () =>
      run(
        Effect.gen(function* () {
          const docs = yield* Docs.Docs
          const image = yield* imageInDoc()
          const doc = yield* docs.create(space, {
            parentId: null,
            title: "Illustrated",
            content: ""
          })
          yield* docs.writeBody(scope, doc.id, image.markdown)
          expect(yield* image.status).toBe("live")
          yield* docs.writeBody(scope, doc.id, "No picture.")
          expect(yield* image.status).toBe("orphaned")
        })
      )
  )

  it.effect("deleting a doc releases the images it and its children use", () =>
    run(
      Effect.gen(function* () {
        const docs = yield* Docs.Docs
        const image = yield* imageInDoc()
        const parent = yield* docs.create(space, {
          parentId: null,
          title: "Album",
          content: ""
        })
        yield* docs.create(space, {
          parentId: parent.id,
          title: "Album page",
          content: image.markdown
        })
        expect(yield* image.status).toBe("live")
        yield* docs.remove(space, parent.id)
        expect(yield* image.status).toBe("orphaned")
      })
    )
  )
})
