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
import {
  createYDoc,
  createYHandshake,
  parseYGeneration,
  type YGeneration
} from "@lexical/y"
import { DbLive, migrationsFolder } from "@pp/db"
import { projectDocAccess } from "@pp/server-core/access/docAccess"
import { projectScope, testUser } from "@pp/server-core/access/testing"
import * as Docs from "@pp/server-core/docs/Docs"
import type { DocAccess } from "@pp/server-core/docs/docSpace"
import * as DocRooms from "@pp/server-core/docs/rooms/DocRooms"
import * as KeyedLock from "@pp/server-core/locks/KeyedLock"
import * as Markdown from "@pp/server-core/markdown/Markdown"
import {
  DocRoomClientControl,
  DocRoomFrame,
  DocRoomServerControl,
  CurrentUser,
  type DocId
} from "@pp/shared"
import * as awarenessProtocol from "@y/protocols/awareness"
import * as syncProtocol from "@y/protocols/sync"
import * as Y from "@y/y"
import { drizzle } from "drizzle-orm/node-postgres"
import { migrate } from "drizzle-orm/node-postgres/migrator"
import * as ConfigProvider from "effect/ConfigProvider"
import * as Context from "effect/Context"
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as Redacted from "effect/Redacted"
import * as Schema from "effect/Schema"
import * as TestClock from "effect/testing/TestClock"
import * as decoding from "lib0/decoding"
import * as encoding from "lib0/encoding"
import { Pool } from "pg"
import { afterAll, beforeAll, describe, expect } from "vitest"

import { DocRoomEditorLive } from "./DocRoomEditor"

const databaseUrl = process.env.PROJECTPROJECT_TEST_DATABASE_URL

const decodeControl = Schema.decodeUnknownSync(DocRoomServerControl)
const encodeControl = Schema.encodeSync(DocRoomClientControl)

const frame = (kind: number, write: (encoder: encoding.Encoder) => void) => {
  const encoder = encoding.createEncoder()
  encoding.writeVarUint(encoder, kind)
  write(encoder)
  return encoding.toUint8Array(encoder)
}

const verdictOf = (controls: ReadonlyArray<typeof DocRoomServerControl.Type>) =>
  controls.find((control) => control.type === "verdict")

const padding = (doc: Y.Doc) => doc.get("padding")

const changed = (doc: Y.Doc, change: () => void) => {
  const before = Y.encodeStateVector(doc)
  change()
  return frame(DocRoomFrame.sync, (encoder) =>
    syncProtocol.writeUpdate(encoder, Y.encodeStateAsUpdate(doc, before))
  )
}

const generationOf = (
  controls: ReadonlyArray<typeof DocRoomServerControl.Type>
) => {
  const verdict = verdictOf(controls)
  return verdict?.type === "verdict"
    ? parseYGeneration(verdict.generation)
    : null
}

const eventually = <A, E, R>(read: Effect.Effect<A, E, R>, expected: A) =>
  Effect.gen(function* () {
    for (let i = 0; i < 100; i++) {
      if ((yield* read) === expected) return
      yield* TestClock.adjust("100 millis")
      yield* TestClock.withLive(Effect.sleep("5 millis"))
    }
    expect(yield* read).toBe(expected)
  })

class BigDoc extends Context.Service<
  BigDoc,
  Readonly<{ id: DocId; generation: string | undefined }>
>()("@pp/backend/docs/DocRooms.postgres.test/BigDoc") {}

const waitForFile = (access: DocAccess, docId: DocId, content: string) =>
  Effect.gen(function* () {
    const docs = yield* Docs.Docs
    yield* eventually(
      Effect.map(docs.get(access, docId), (doc) => doc.content),
      content
    )
  })

describe.skipIf(!databaseUrl)("DocRooms", () => {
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
  const root = mkdtempSync(join(tmpdir(), "projectproject-rooms-"))
  const docsDir = join(root, "orgs", id, "projects", "project", "docs")
  let pool: Pool
  let layer: Layer.Layer<
    | DocRooms.DocRooms
    | DocRooms.DocRoomEditor
    | Docs.Docs
    | FileSystem.FileSystem
  >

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
    layer = DocRooms.layer.pipe(
      Layer.provideMerge(DocRoomEditorLive),
      Layer.provideMerge(Docs.layer),
      Layer.provide(KeyedLock.layer),
      Layer.provide(
        DbLive.pipe(
          Layer.provide(PgClient.layer({ url: Redacted.make(databaseUrl) }))
        )
      ),
      Layer.provide(Markdown.layer),
      Layer.provide(BunCrypto.layer),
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
    try {
      await pool.query("DELETE FROM organization WHERE id = $1", [id])
      await pool.query('DELETE FROM "user" WHERE id = $1', [id])
    } finally {
      await pool.end()
    }
  })

  const run = <A, E, R = never>(
    effect: Effect.Effect<
      A,
      E,
      | DocRooms.DocRooms
      | DocRooms.DocRoomEditor
      | Docs.Docs
      | FileSystem.FileSystem
      | CurrentUser
      | R
    >
  ) =>
    effect.pipe(
      Effect.provideService(CurrentUser, testUser(scope.userId)),
      Effect.provide(Layer.suspend(() => layer))
    )

  const joinAs = Effect.fn("joinAs")(function* (
    docId: DocId,
    options: Readonly<{
      canWrite?: boolean
      doc?: Y.Doc
      generation?: YGeneration | null
    }> = {}
  ) {
    const rooms = yield* DocRooms.DocRooms
    const editor = yield* DocRooms.DocRoomEditor
    const doc = options.doc ?? new Y.Doc()
    const controls: Array<typeof DocRoomServerControl.Type> = []
    const replies: Array<Uint8Array> = []
    const presence: Array<Uint8Array> = []
    const closed: Array<number> = []
    const session = yield* rooms.join(
      space,
      docId,
      { userId: id, canWrite: options.canWrite ?? true },
      {
        send: (bytes) => {
          const decoder = decoding.createDecoder(bytes)
          const kind = decoding.readVarUint(decoder)
          if (kind === DocRoomFrame.control)
            controls.push(decodeControl(decoding.readVarString(decoder)))
          if (kind === DocRoomFrame.awareness) presence.push(bytes)
          if (kind !== DocRoomFrame.sync) return
          const reply = encoding.createEncoder()
          encoding.writeVarUint(reply, DocRoomFrame.sync)
          syncProtocol.readSyncMessage(decoder, reply, doc, "room")
          if (encoding.length(reply) > 1)
            replies.push(encoding.toUint8Array(reply))
        },
        close: (code) => {
          closed.push(code)
        }
      }
    )
    const send = (bytes: Uint8Array) =>
      Effect.gen(function* () {
        yield* session.receive(bytes)
        for (let next = replies.shift(); next; next = replies.shift())
          yield* session.receive(next)
      })
    const sendControl = (message: typeof DocRoomClientControl.Type) =>
      send(
        frame(DocRoomFrame.control, (encoder) =>
          encoding.writeVarString(encoder, encodeControl(message))
        )
      )
    const generation = options.generation ?? null
    yield* sendControl({
      type: "handshake",
      handshake: createYHandshake({
        generation,
        hasLocalEdits: generation !== null
      })
    })
    yield* send(
      frame(DocRoomFrame.sync, (encoder) =>
        syncProtocol.writeSyncStep1(encoder, doc)
      )
    )
    const verdict = controls.find((control) => control.type === "verdict")
    if (verdict?.type === "verdict" && verdict.verdict === "bootstrap") {
      yield* sendControl({
        type: "handshake",
        handshake: createYHandshake({
          generation: parseYGeneration(verdict.generation),
          hasLocalEdits: false
        })
      })
      yield* send(
        frame(DocRoomFrame.sync, (encoder) =>
          syncProtocol.writeSyncStep1(encoder, doc)
        )
      )
    }
    const change = (markdown: string) =>
      Effect.gen(function* () {
        const update = yield* editor.edit(
          Y.encodeStateAsUpdate(doc),
          markdown,
          `user:${id}`
        )
        if (update !== null) Y.applyUpdate(doc, update)
        return update
      })
    return {
      ...session,
      doc,
      controls,
      presence,
      closed,
      send,
      sendControl,
      change,
      markdown: Effect.suspend(() => editor.read(Y.encodeStateAsUpdate(doc))),
      type: (markdown: string) =>
        Effect.gen(function* () {
          const update = yield* change(markdown)
          if (update === null) return
          yield* send(
            frame(DocRoomFrame.sync, (encoder) =>
              syncProtocol.writeUpdate(encoder, update)
            )
          )
        })
    }
  })

  it.effect(
    "sends an edit made through the API to everyone in the room and writes the file",
    () =>
      run(
        Effect.gen(function* () {
          const docs = yield* Docs.Docs
          const rooms = yield* DocRooms.DocRooms
          const created = yield* docs.create(space, {
            parentId: null,
            title: "Api edit",
            content: "First paragraph.\n\nSecond paragraph."
          })
          const editor = yield* joinAs(created.id)
          expect(yield* editor.markdown).toBe(
            "First paragraph.\n\nSecond paragraph."
          )

          yield* rooms.edit(
            space,
            created.id,
            () =>
              Effect.succeed("First paragraph.\n\nSecond paragraph, edited."),
            "agent:test"
          )

          const seen = yield* joinAs(created.id)
          expect(yield* seen.markdown).toBe(
            "First paragraph.\n\nSecond paragraph, edited."
          )
          expect((yield* docs.get(access, created.id)).content).toBe(
            "First paragraph.\n\nSecond paragraph, edited."
          )
          yield* editor.leave
          yield* seen.leave
        })
      )
  )

  it.effect(
    "applies an edit to the doc's latest saved text, keeping changes saved after the writer read it",
    () =>
      run(
        Effect.gen(function* () {
          const docs = yield* Docs.Docs
          const rooms = yield* DocRooms.DocRooms
          const created = yield* docs.create(space, {
            parentId: null,
            title: "Read then edit",
            content: "First paragraph.\n\nSecond paragraph."
          })
          yield* rooms.edit(
            space,
            created.id,
            () =>
              Effect.succeed("First paragraph.\n\nSecond paragraph, edited."),
            "user:test"
          )

          yield* rooms.edit(
            space,
            created.id,
            Effect.map((saved) =>
              saved.replace("First paragraph.", "First paragraph, agent.")
            ),
            "agent:test"
          )

          expect((yield* docs.get(access, created.id)).content).toBe(
            "First paragraph, agent.\n\nSecond paragraph, edited."
          )
        })
      )
  )

  it.effect(
    "writes what someone types in the room back to the doc's file",
    () =>
      run(
        Effect.gen(function* () {
          const docs = yield* Docs.Docs
          const created = yield* docs.create(space, {
            parentId: null,
            title: "Typed",
            content: "Hello."
          })
          const editor = yield* joinAs(created.id)
          yield* editor.type("Hello, room.")
          yield* waitForFile(access, created.id, "Hello, room.")
          yield* editor.leave
        })
      )
  )

  it.effect(
    "takes in a change made to the doc's file while its room was closed",
    () =>
      run(
        Effect.gen(function* () {
          const docs = yield* Docs.Docs
          const created = yield* docs.create(space, {
            parentId: null,
            title: "Changed on disk",
            content: "Before."
          })
          const first = yield* joinAs(created.id)
          yield* first.leave

          yield* docs.writeBody(space, created.id, "After.")

          const editor = yield* joinAs(created.id)
          expect(yield* editor.markdown).toBe("After.")
          yield* editor.leave
        })
      )
  )

  it.effect(
    "keeps typing the file doesn't hold yet when an edit comes in through the API",
    () =>
      run(
        Effect.gen(function* () {
          const docs = yield* Docs.Docs
          const rooms = yield* DocRooms.DocRooms
          const created = yield* docs.create(space, {
            parentId: null,
            title: "Typing and api",
            content: "First paragraph.\n\nSecond paragraph."
          })
          const editor = yield* joinAs(created.id)
          yield* editor.type("First paragraph, typed.\n\nSecond paragraph.")

          yield* rooms.edit(
            space,
            created.id,
            () =>
              Effect.succeed(
                "First paragraph.\n\nSecond paragraph, from the API."
              ),
            "agent:test"
          )

          expect((yield* docs.get(access, created.id)).content).toBe(
            "First paragraph, typed.\n\nSecond paragraph, from the API."
          )
          yield* editor.leave
        })
      )
  )

  it.effect(
    "shows a change made to the doc's file while its room is open, without anyone typing",
    () =>
      run(
        Effect.gen(function* () {
          const docs = yield* Docs.Docs
          const created = yield* docs.create(space, {
            parentId: null,
            title: "Changed while open",
            content: "Before."
          })
          const editor = yield* joinAs(created.id)

          yield* docs.writeBody(space, created.id, "After.")

          yield* eventually(editor.markdown, "After.")
          yield* editor.leave
        })
      )
  )

  it.effect(
    "leaves a doc's file byte for byte unchanged when someone opens it and leaves",
    () =>
      run(
        Effect.gen(function* () {
          const docs = yield* Docs.Docs
          const fs = yield* FileSystem.FileSystem
          const created = yield* docs.create(space, {
            parentId: null,
            title: "Untouched",
            content: "* A star bullet\n* Another\n\n__Bold__ and _emphasis_  \n"
          })
          const file = join(docsDir, "untouched.md")
          const before = yield* fs.readFileString(file)

          const editor = yield* joinAs(created.id)
          yield* editor.leave

          expect(yield* fs.readFileString(file)).toBe(before)
        })
      )
  )

  it.effect("ignores edits from members who can only read docs", () =>
    run(
      Effect.gen(function* () {
        const docs = yield* Docs.Docs
        const created = yield* docs.create(space, {
          parentId: null,
          title: "Read only",
          content: "Original."
        })
        const reader = yield* joinAs(created.id, { canWrite: false })
        yield* reader.type("Changed by a reader.")

        const writer = yield* joinAs(created.id)
        expect(yield* writer.markdown).toBe("Original.")
        yield* reader.leave
        yield* writer.leave
      })
    )
  )

  it.effect("shares one small presence, under the member's own user id", () =>
    run(
      Effect.gen(function* () {
        const docs = yield* Docs.Docs
        const created = yield* docs.create(space, {
          parentId: null,
          title: "Presence",
          content: "Original."
        })
        const watcher = yield* joinAs(created.id)
        const sender = yield* joinAs(created.id)
        const awareness = new awarenessProtocol.Awareness(sender.doc)
        const share = (userId: string, cursor: string | null = null) => {
          awareness.setLocalState({ userId, cursor })
          return sender.send(
            frame(DocRoomFrame.awareness, (encoder) =>
              encoding.writeVarUint8Array(
                encoder,
                awarenessProtocol.encodeAwarenessUpdate(awareness, [
                  awareness.clientID
                ])
              )
            )
          )
        }
        const before = watcher.presence.length

        yield* share(randomUUID())
        expect(watcher.presence.length).toBe(before)
        yield* share(id)
        expect(watcher.presence.length).toBe(before + 1)
        yield* share(id, "x".repeat(5000))
        awareness.clientID++
        yield* share(id)
        expect(watcher.presence.length).toBe(before + 1)
        yield* sender.leave
        yield* watcher.leave
      })
    )
  )

  it.effect("closes a connection that keeps asking for the whole doc", () =>
    run(
      Effect.gen(function* () {
        const docs = yield* Docs.Docs
        const created = yield* docs.create(space, {
          parentId: null,
          title: "Repeated sync",
          content: "Original."
        })
        const editor = yield* joinAs(created.id)
        expect(editor.closed).toEqual([])
        yield* editor.send(
          frame(DocRoomFrame.sync, (encoder) =>
            syncProtocol.writeSyncStep1(encoder, new Y.Doc())
          )
        )
        expect(editor.closed).toEqual([4004])
        yield* editor.leave
      })
    )
  )

  it.effect(
    "refuses to grow a full doc, but lets someone make it smaller",
    () =>
      run(
        Effect.gen(function* () {
          const docs = yield* Docs.Docs
          const created = yield* docs.create(space, {
            parentId: null,
            title: "Full",
            content: "Original."
          })
          const big = yield* joinAs(created.id)
          yield* big.send(
            changed(big.doc, () =>
              padding(big.doc).insert(0, "a".repeat(16_700_000))
            )
          )
          expect(big.closed).toEqual([])
          yield* big.send(
            changed(big.doc, () =>
              padding(big.doc).insert(0, "b".repeat(300_000))
            )
          )
          expect(big.closed).toEqual([4005])
          expect(big.controls).toContainEqual({ type: "doc-full" })

          const next = yield* joinAs(created.id)
          expect(padding(next.doc).length).toBe(16_700_000)
          yield* next.send(
            changed(next.doc, () => padding(next.doc).delete(0, 16_700_000))
          )
          yield* next.send(
            changed(next.doc, () =>
              padding(next.doc).insert(0, "b".repeat(300_000))
            )
          )
          expect(next.closed).toEqual([])
          yield* big.leave
          yield* next.leave
        })
      )
  )

  const quietForADay = (docId: DocId) =>
    Effect.promise(() =>
      pool.query(
        "UPDATE doc_room SET updated_at = now() - interval '25 hours' WHERE doc_id = $1",
        [docId]
      )
    )

  it.live(
    "clears a doc's old history once it has been quiet, and not before",
    () =>
      run(
        Effect.gen(function* () {
          const docs = yield* Docs.Docs
          const rooms = yield* DocRooms.DocRooms
          const created = yield* docs.create(space, {
            parentId: null,
            title: "Long history",
            content: "Original."
          })
          const stored = Effect.promise(() =>
            pool.query<{ size: number }>(
              "SELECT length(state) AS size FROM doc_room WHERE doc_id = $1",
              [created.id]
            )
          ).pipe(Effect.map((result) => result.rows[0]?.size ?? 0))
          const editor = yield* joinAs(created.id)
          yield* editor.send(
            changed(editor.doc, () => {
              for (let i = 0; i < 40_000; i++)
                padding(editor.doc).insert(0, [i])
            })
          )
          yield* editor.leave
          expect(yield* stored).toBeGreaterThan(300_000)

          const soon = yield* rooms.snapshot(space, created.id)
          expect(soon?.generation).toBe(
            generationOf(editor.controls)?.toString()
          )

          yield* quietForADay(created.id)
          const later = yield* rooms.snapshot(space, created.id)
          expect(yield* stored).toBeLessThan(5_000)

          const back = yield* joinAs(created.id, {
            doc: createYDoc(later?.state),
            generation: parseYGeneration(later?.generation)
          })
          expect(verdictOf(back.controls)).toMatchObject({ verdict: "admit" })
          expect(yield* back.markdown).toBe("Original.")
          yield* back.leave
        })
      )
  )

  const BigDocLive = Layer.effect(
    BigDoc,
    run(
      Effect.gen(function* () {
        const docs = yield* Docs.Docs
        const rooms = yield* DocRooms.DocRooms
        const row = `|${" a |".repeat(10)}\n`
        const { id } = yield* docs.create(space, {
          parentId: null,
          title: "Big table",
          content: `${row}|${" --- |".repeat(10)}\n${row.repeat(450)}`
        })
        const seeded = yield* rooms.snapshot(space, id)
        return { id, generation: seeded?.generation }
      })
    )
  )

  it.layer(BigDocLive, { excludeTestServices: true })(
    "a big doc without any old history",
    (it) => {
      it.effect("keeps its stored doc, and is checked once a day", () =>
        run(
          Effect.gen(function* () {
            const big = yield* BigDoc
            const rooms = yield* DocRooms.DocRooms
            yield* quietForADay(big.id)
            const later = yield* rooms.snapshot(space, big.id)
            expect(big.generation).toBeDefined()
            expect(later?.generation).toBe(big.generation)
            const checked = yield* Effect.promise(() =>
              pool.query(
                "SELECT updated_at > now() - interval '1 hour' AS today FROM doc_room WHERE doc_id = $1",
                [big.id]
              )
            )
            expect(checked.rows).toEqual([{ today: true }])
          })
        )
      )
    }
  )

  it.live("keeps the stored doc when its file is missing edits", () =>
    run(
      Effect.gen(function* () {
        const docs = yield* Docs.Docs
        const rooms = yield* DocRooms.DocRooms
        const created = yield* docs.create(space, {
          parentId: null,
          title: "File behind",
          content: "Original."
        })
        const editor = yield* joinAs(created.id)
        yield* editor.send(
          changed(editor.doc, () => {
            for (let i = 0; i < 40_000; i++) padding(editor.doc).insert(0, [i])
          })
        )
        yield* editor.type("Only in the stored doc.")
        yield* editor.leave
        const { fileHash } = yield* docs.writeBody(
          space,
          created.id,
          "Original."
        )
        yield* Effect.promise(() =>
          pool.query("UPDATE doc_room SET file_hash = $2 WHERE doc_id = $1", [
            created.id,
            fileHash
          ])
        )
        yield* quietForADay(created.id)
        yield* rooms.snapshot(space, created.id)
        const back = yield* joinAs(created.id)
        expect(yield* back.markdown).toBe("Only in the stored doc.")
        yield* back.leave
      })
    )
  )

  it.effect("ignores a handoff from a client the room didn't find stale", () =>
    run(
      Effect.gen(function* () {
        const docs = yield* Docs.Docs
        const created = yield* docs.create(space, {
          parentId: null,
          title: "Handoff",
          content: "Original."
        })
        const editor = yield* joinAs(created.id)
        yield* editor.sendControl({
          type: "handoff",
          text: "Not stale.",
          state: Y.encodeStateAsUpdate(editor.doc)
        })

        expect(editor.controls).not.toContainEqual({ type: "handoff-stored" })
        const stored = yield* Effect.promise(() =>
          pool.query("SELECT 1 FROM doc_room_record WHERE doc_id = $1", [
            created.id
          ])
        )
        expect(stored.rows).toEqual([])
        yield* editor.leave
      })
    )
  )

  it.effect(
    "reloads a client that sends a broken update, and the room carries on",
    () =>
      run(
        Effect.gen(function* () {
          const docs = yield* Docs.Docs
          const created = yield* docs.create(space, {
            parentId: null,
            title: "Broken update",
            content: "Original."
          })
          const broken = yield* joinAs(created.id)
          const other = yield* joinAs(created.id)

          yield* broken.send(
            frame(DocRoomFrame.sync, (encoder) =>
              syncProtocol.writeUpdate(encoder, new Uint8Array([1, 2, 3, 4, 5]))
            )
          )
          expect(broken.controls).toContainEqual({ type: "reload" })
          expect(broken.closed).toEqual([4002])
          yield* broken.leave

          yield* other.type("Still editing.")
          yield* other.leave
          expect((yield* docs.get(access, created.id)).content).toBe(
            "Still editing."
          )
        })
      )
  )

  it.effect(
    "never merges a client from an older room, and stores its unsent edits",
    () =>
      run(
        Effect.gen(function* () {
          const docs = yield* Docs.Docs
          const created = yield* docs.create(space, {
            parentId: null,
            title: "Stale",
            content: "Original."
          })
          const first = yield* joinAs(created.id)
          const generation = generationOf(first.controls)
          yield* first.leave
          yield* Effect.promise(() =>
            pool.query("DELETE FROM doc_room WHERE doc_id = $1", [created.id])
          )
          yield* first.change("Typed while the room was reset.")

          const stale = yield* joinAs(created.id, {
            doc: first.doc,
            generation
          })
          expect(verdictOf(stale.controls)).toMatchObject({ verdict: "stale" })
          yield* stale.sendControl({
            type: "handoff",
            text: "Typed while the room was reset.",
            state: Y.encodeStateAsUpdate(first.doc)
          })

          expect(stale.controls).toContainEqual({ type: "handoff-stored" })
          const stored = yield* Effect.promise(() =>
            pool.query("SELECT text FROM doc_room_record WHERE doc_id = $1", [
              created.id
            ])
          )
          expect(stored.rows).toEqual([
            { text: "Typed while the room was reset." }
          ])
          expect((yield* docs.get(access, created.id)).content).toBe(
            "Original."
          )
        })
      )
  )

  it.effect("stores only someone's five newest sets of unsent edits", () =>
    run(
      Effect.gen(function* () {
        const docs = yield* Docs.Docs
        const created = yield* docs.create(space, {
          parentId: null,
          title: "Many handoffs",
          content: "Original."
        })
        const first = yield* joinAs(created.id)
        const generation = generationOf(first.controls)
        yield* first.leave
        yield* Effect.promise(() =>
          pool.query("DELETE FROM doc_room WHERE doc_id = $1", [created.id])
        )
        const stale = yield* joinAs(created.id, { doc: first.doc, generation })
        for (let i = 1; i <= 7; i++) {
          yield* stale.sendControl({
            type: "handshake",
            handshake: createYHandshake({ generation, hasLocalEdits: true })
          })
          yield* stale.sendControl({
            type: "handoff",
            text: `Edit ${i}`,
            state: new Uint8Array([i])
          })
        }
        yield* stale.leave

        const stored = yield* Effect.promise(() =>
          pool.query(
            "SELECT text FROM doc_room_record WHERE doc_id = $1 ORDER BY received_at",
            [created.id]
          )
        )
        expect(stored.rows.map((row) => row.text)).toEqual([
          "Edit 3",
          "Edit 4",
          "Edit 5",
          "Edit 6",
          "Edit 7"
        ])
      })
    )
  )

  it.effect(
    "lets a client carry on after a server restart with the edits it made meanwhile",
    () =>
      Effect.gen(function* () {
        const before = yield* run(
          Effect.gen(function* () {
            const docs = yield* Docs.Docs
            const created = yield* docs.create(space, {
              parentId: null,
              title: "Restart",
              content: "Original."
            })
            const editor = yield* joinAs(created.id)
            yield* editor.leave
            yield* editor.change("Edited while the server restarted.")
            return {
              id: created.id,
              doc: editor.doc,
              generation: generationOf(editor.controls)
            }
          })
        )

        yield* run(
          Effect.gen(function* () {
            const docs = yield* Docs.Docs
            const editor = yield* joinAs(before.id, {
              doc: before.doc,
              generation: before.generation
            })
            expect(verdictOf(editor.controls)).toMatchObject({
              verdict: "admit"
            })
            yield* editor.leave
            expect((yield* docs.get(access, before.id)).content).toBe(
              "Edited while the server restarted."
            )
          })
        )
      })
  )

  const whileSavesFail = <A, E, R>(
    table: "doc_index" | "doc_room",
    docId: DocId,
    effect: Effect.Effect<A, E, R>
  ) =>
    Effect.acquireUseRelease(
      Effect.promise(() =>
        pool.query(`
          CREATE FUNCTION fail_save() RETURNS trigger LANGUAGE plpgsql
            AS $$ BEGIN RAISE EXCEPTION 'save failed'; END $$;
          CREATE TRIGGER fail_save BEFORE UPDATE ON ${table}
            FOR EACH ROW WHEN (OLD.doc_id = '${docId}')
            EXECUTE FUNCTION fail_save();`)
      ),
      () => effect,
      () => Effect.promise(() => pool.query("DROP FUNCTION fail_save CASCADE"))
    )

  it.effect.each(["doc_index", "doc_room"] as const)(
    "keeps edits exactly once when saving to %s fails as the last person leaves",
    (table) =>
      run(
        Effect.gen(function* () {
          const docs = yield* Docs.Docs
          const created = yield* docs.create(space, {
            parentId: null,
            title: `Failed save ${table}`,
            content: "Original."
          })
          const editor = yield* joinAs(created.id)
          const typed = "Original.\n\nTyped while saving failed."
          yield* whileSavesFail(
            table,
            created.id,
            editor.type(typed).pipe(Effect.andThen(editor.leave))
          )

          const back = yield* joinAs(created.id, {
            doc: editor.doc,
            generation: generationOf(editor.controls)
          })
          expect(yield* back.markdown).toBe(typed)
          yield* back.leave
          expect((yield* docs.get(access, created.id)).content).toBe(typed)
        })
      )
  )

  it.effect(
    "saves by itself once saving works again, with the doc closed",
    () =>
      run(
        Effect.gen(function* () {
          const docs = yield* Docs.Docs
          const created = yield* docs.create(space, {
            parentId: null,
            title: "Retried save",
            content: "Original."
          })
          const editor = yield* joinAs(created.id)
          yield* whileSavesFail(
            "doc_room",
            created.id,
            editor.type("Edited.").pipe(Effect.andThen(editor.leave))
          )
          const savedVersion = Effect.promise(() =>
            pool.query<{ version: number }>(
              "SELECT version FROM doc_room WHERE doc_id = $1",
              [created.id]
            )
          ).pipe(Effect.map((result) => result.rows[0]?.version))
          expect(yield* savedVersion).toBe(1)
          yield* eventually(savedVersion, 2)
        })
      )
  )

  it.effect(
    "accepts an API edit that can't be saved yet, and saves it while the doc stays open",
    () =>
      run(
        Effect.gen(function* () {
          const docs = yield* Docs.Docs
          const rooms = yield* DocRooms.DocRooms
          const created = yield* docs.create(space, {
            parentId: null,
            title: "Unsaved API edit",
            content: "Original."
          })
          const open = yield* joinAs(created.id)
          yield* whileSavesFail(
            "doc_index",
            created.id,
            rooms.edit(
              space,
              created.id,
              () => Effect.succeed("Original.\n\nFrom the API."),
              "agent:test"
            )
          )
          yield* waitForFile(access, created.id, "Original.\n\nFrom the API.")
          yield* open.leave
        })
      )
  )

  it.effect(
    "saves an API edit whose request was cancelled while it waited to save",
    () =>
      run(
        Effect.gen(function* () {
          const docs = yield* Docs.Docs
          const rooms = yield* DocRooms.DocRooms
          const created = yield* docs.create(space, {
            parentId: null,
            title: "Cancelled API edit",
            content: "Original."
          })
          const open = yield* joinAs(created.id)
          const edit = (change: Effect.Effect<string, "refused">) =>
            Effect.forkChild(
              rooms.edit(space, created.id, () => change, "agent:test"),
              { startImmediately: true }
            )
          const editing = yield* Deferred.make<void>()
          const finishEdit = yield* Deferred.make<void>()
          const cancelled = yield* edit(
            Deferred.succeed(editing, undefined).pipe(
              Effect.andThen(Deferred.await(finishEdit)),
              Effect.as("Edited.")
            )
          )
          yield* Deferred.await(editing)
          const blockingSave = yield* Deferred.make<void>()
          const refuse = yield* Deferred.make<string, "refused">()
          const blocking = yield* edit(
            Deferred.succeed(blockingSave, undefined).pipe(
              Effect.andThen(Deferred.await(refuse))
            )
          )
          yield* Deferred.succeed(finishEdit, undefined)
          yield* Deferred.await(blockingSave)
          const cancel = yield* Effect.forkChild(Fiber.interrupt(cancelled), {
            startImmediately: true
          })
          yield* Deferred.fail(refuse, "refused")
          yield* Fiber.await(blocking)
          yield* Fiber.await(cancel)
          yield* waitForFile(access, created.id, "Edited.")
          yield* open.leave
        })
      )
  )

  it.effect("keeps a doc's room when the doc index is rebuilt", () =>
    run(
      Effect.gen(function* () {
        const docs = yield* Docs.Docs
        const created = yield* docs.create(space, {
          parentId: null,
          title: "Rebuilt",
          content: "Original."
        })
        const first = yield* joinAs(created.id)
        const generation = generationOf(first.controls)
        yield* first.leave
        yield* first.change("Edited while the index was rebuilt.")

        yield* docs.rebuildIndex(space)

        const back = yield* joinAs(created.id, { doc: first.doc, generation })
        expect(verdictOf(back.controls)).toMatchObject({ verdict: "admit" })
        yield* back.leave
        expect((yield* docs.get(access, created.id)).content).toBe(
          "Edited while the index was rebuilt."
        )
      })
    )
  )

  it.effect(
    "takes a file change in once, even when the server restarts right after",
    () =>
      Effect.gen(function* () {
        const before = yield* run(
          Effect.gen(function* () {
            const docs = yield* Docs.Docs
            const created = yield* docs.create(space, {
              parentId: null,
              title: "Changed then restarted",
              content: "Before."
            })
            const editor = yield* joinAs(created.id)
            yield* docs.writeBody(space, created.id, "Before. Changed on disk.")
            yield* eventually(editor.markdown, "Before. Changed on disk.")
            return {
              id: created.id,
              doc: editor.doc,
              generation: generationOf(editor.controls)
            }
          })
        )

        yield* run(
          Effect.gen(function* () {
            const docs = yield* Docs.Docs
            const editor = yield* joinAs(before.id, {
              doc: before.doc,
              generation: before.generation
            })
            yield* editor.leave
            expect((yield* docs.get(access, before.id)).content).toBe(
              "Before. Changed on disk."
            )
          })
        )
      })
  )

  it.effect(
    "seeds a room snapshot on first open, serves live or stored state, and admits a client seeded from it",
    () =>
      run(
        Effect.gen(function* () {
          const docs = yield* Docs.Docs
          const rooms = yield* DocRooms.DocRooms
          const editor = yield* DocRooms.DocRoomEditor
          const created = yield* docs.create(space, {
            parentId: null,
            title: "Snapshot",
            content: "Initial."
          })

          const firstSnapshot = yield* rooms.snapshot(space, created.id)
          expect(firstSnapshot).not.toBeNull()
          if (firstSnapshot === null) return
          expect(yield* editor.read(firstSnapshot.state)).toBe("Initial.")

          const live = yield* joinAs(created.id)
          yield* live.type("Live typing.")
          const liveSnapshot = yield* rooms.snapshot(space, created.id)
          expect(liveSnapshot).not.toBeNull()
          if (liveSnapshot === null) return
          expect(liveSnapshot.generation).toBe(firstSnapshot.generation)
          expect(yield* editor.read(liveSnapshot.state)).toBe("Live typing.")
          yield* live.leave

          const storedSnapshot = yield* rooms.snapshot(space, created.id)
          expect(storedSnapshot).not.toBeNull()
          if (storedSnapshot === null) return
          expect(storedSnapshot.generation).toBe(firstSnapshot.generation)
          expect(yield* editor.read(storedSnapshot.state)).toBe("Live typing.")

          const clientDoc = createYDoc(storedSnapshot.state)
          const early = yield* editor.edit(
            storedSnapshot.state,
            "Live typing. Early edit.",
            `user:${id}`
          )
          if (early !== null) Y.applyUpdate(clientDoc, early)

          const joined = yield* joinAs(created.id, {
            doc: clientDoc,
            generation: parseYGeneration(storedSnapshot.generation)
          })
          expect(verdictOf(joined.controls)).toMatchObject({ verdict: "admit" })
          yield* joined.leave
          expect((yield* docs.get(access, created.id)).content).toBe(
            "Live typing. Early edit."
          )
        })
      )
  )

  it.effect(
    "returns no snapshot when the doc's file changed on disk while its room was closed",
    () =>
      run(
        Effect.gen(function* () {
          const docs = yield* Docs.Docs
          const rooms = yield* DocRooms.DocRooms
          const created = yield* docs.create(space, {
            parentId: null,
            title: "Stale file snapshot",
            content: "Before."
          })
          const first = yield* joinAs(created.id)
          yield* first.leave

          yield* docs.writeBody(space, created.id, "Changed on disk.")

          expect(yield* rooms.snapshot(space, created.id)).toBeNull()
        })
      )
  )

  it.effect(
    "keeps serving a doc's room snapshot after the doc is pinned or renamed",
    () =>
      run(
        Effect.gen(function* () {
          const docs = yield* Docs.Docs
          const rooms = yield* DocRooms.DocRooms
          const created = yield* docs.create(space, {
            parentId: null,
            title: "Pinned snapshot",
            content: "Body."
          })
          const first = yield* joinAs(created.id)
          yield* first.leave

          yield* docs.pin(space, created.id, { pinned: true })
          yield* docs.rename(space, created.id, { title: "Renamed snapshot" })

          expect(yield* rooms.snapshot(space, created.id)).not.toBeNull()
        })
      )
  )
})
