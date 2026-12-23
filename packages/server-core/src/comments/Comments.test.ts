// @effect-diagnostics-next-line nodeBuiltinImport:off
import { randomUUID } from "node:crypto"

import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import * as BunServices from "@effect/platform-bun/BunServices"
import { it } from "@effect/vitest"
import { DbLive, migrationsFolder, PgLive } from "@pp/db"
import { commentIndex } from "@pp/db/schema"
import { EMPTY_TICKET_RELATIONS } from "@pp/shared"
import { ActivityActor, CommentId, NotFound, ProjectScope } from "@pp/shared"
import { drizzle } from "drizzle-orm/node-postgres"
import { migrate } from "drizzle-orm/node-postgres/migrator"
import * as ConfigProvider from "effect/ConfigProvider"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as Schema from "effect/Schema"
import { Client, Pool } from "pg"
import { beforeAll, describe, expect } from "vitest"

import { databaseLayer } from "../../test/database"
import { projectScope } from "../access/testing"
import * as TicketActivity from "../activity/TicketActivity"
import * as TicketBranchIndex from "../git/TicketBranchIndex"
import * as KeyedLock from "../locks/KeyedLock"
import * as Markdown from "../markdown/Markdown"
import { FinishedStatuses } from "../projects/FinishedStatuses"
import * as ProjectMembers from "../projects/ProjectMembers"
import * as Projects from "../projects/Projects"
import {
  makeFakeFigmaLinks,
  makeFakeTicketIndex,
  makeRecordingAttachments,
  makeTicketDocument,
  ticketId,
  unexpected,
  userId
} from "../tickets/testing"
import * as TicketDocs from "../tickets/TicketDocs"
import * as TicketIndex from "../tickets/TicketIndex"
import * as Users from "../users/Users"
import * as Comments from "./Comments"
import { parseCommentsRegion, serializeCommentsRegion } from "./comments-region"

const decodeCommentIdSync = Schema.decodeSync(CommentId)

const decodeUnknownCommentId = Schema.decodeUnknownEffect(CommentId)

const databaseUrl = process.env.PROJECTPROJECT_TEST_DATABASE_URL

if (databaseUrl) {
  const url = new URL(databaseUrl)
  if (
    !["127.0.0.1", "localhost"].includes(url.hostname) ||
    !url.pathname.startsWith("/projectproject_effect_v4_")
  ) {
    throw new Error("Test requires an isolated local database")
  }
  process.env.DATABASE_URL = databaseUrl
}

const at = (value: string) => DateTime.toDate(DateTime.makeUnsafe(value))

const document = makeTicketDocument("T-1", { body: "# Comments\n" })

const projectId = randomUUID()

const FakeProjects = Layer.merge(
  Layer.succeed(Projects.Projects, {
    list: () => unexpected("Projects.list"),
    listPaged: () => unexpected("Projects.listPaged"),
    create: () => unexpected("Projects.create"),
    get: () => unexpected("Projects.get"),
    key: () => unexpected("Projects.key"),
    update: () => unexpected("Projects.update"),
    updateSetup: () => unexpected("Projects.updateSetup"),
    remove: () => unexpected("Projects.remove")
  } satisfies Projects.Projects["Service"]),
  Layer.mock(ProjectMembers.ProjectMembers, {
    memberIds: () => Effect.succeed(new Set(["user-1", "user-2"]))
  })
)

const FakeTicketIndex = Layer.succeed(TicketIndex.TicketIndex, {
  projectsFor: () => unexpected("TicketIndex.projectsFor"),
  assignedTo: () => unexpected("TicketIndex.assignedTo"),
  touchedBy: () => unexpected("TicketIndex.touchedBy"),
  countAssignedByStatus: () => unexpected("TicketIndex.countAssignedByStatus"),
  assignedPerProject: () => unexpected("TicketIndex.assignedPerProject"),
  projectFor: () => unexpected("TicketIndex.projectFor"),
  list: () => unexpected("TicketIndex.list"),
  detailMeta: () => unexpected("TicketIndex.detailMeta"),
  gitEntries: () => unexpected("TicketIndex.gitEntries"),
  archivedIds: () => Effect.succeed([]),
  titles: () => unexpected("TicketIndex.titles"),
  query: () => unexpected("TicketIndex.query"),
  querySections: () => unexpected("TicketIndex.querySections"),
  sequence: () => unexpected("TicketIndex.sequence"),
  orderKeyFor: () => unexpected("TicketIndex.orderKeyFor"),
  topRank: () => unexpected("TicketIndex.topRank"),
  rankGap: () => unexpected("TicketIndex.rankGap"),
  count: () => unexpected("TicketIndex.count"),
  listIds: () => unexpected("TicketIndex.listIds"),
  sprintTickets: () => unexpected("TicketIndex.sprintTickets"),
  existingIds: () => unexpected("TicketIndex.existingIds"),
  mentionableIds: () => unexpected("TicketIndex.mentionableIds"),
  movedTo: () => unexpected("TicketIndex.movedTo"),
  reserveTicketNumber: () => unexpected("TicketIndex.reserveTicketNumber"),
  projectKeys: () => unexpected("TicketIndex.projectKeys"),
  syncFormerKeys: () => unexpected("TicketIndex.syncFormerKeys"),
  tagUsageCounts: () => unexpected("TicketIndex.tagUsageCounts"),
  findTicketIdsByTag: () => unexpected("TicketIndex.findTicketIdsByTag"),
  findTicketIdsByStatus: () => unexpected("TicketIndex.findTicketIdsByStatus"),
  upsertTicket: () => unexpected("TicketIndex.upsertTicket"),
  relationsOf: () => Effect.succeed(EMPTY_TICKET_RELATIONS),
  relationsOfMany: () => Effect.succeed(new Map()),
  relationEdges: () => Effect.succeed([]),
  deleteTicket: () => unexpected("TicketIndex.deleteTicket")
} satisfies TicketIndex.TicketIndex["Service"])

const FakeTicketBranchIndex = Layer.succeed(
  TicketBranchIndex.TicketBranchIndex,
  {
    findTicketsByBranch: () => unexpected("TicketIndex.findTicketsByBranch"),
    findStackLayers: () => unexpected("TicketIndex.findStackLayers"),
    stacksFor: () => unexpected("TicketIndex.stacksFor"),
    findMergesAwaiting: () => unexpected("TicketIndex.findMergesAwaiting"),
    isRepositoryBranchAttached: () => Effect.succeed(false),
    getBranchDeletedAt: () => Effect.succeed(null),
    markBranchStale: () => unexpected("TicketIndex.markBranchStale"),
    clearBranchStale: () => unexpected("TicketIndex.clearBranchStale")
  }
)

const author = {
  id: userId("user-1"),
  email: "user@example.com",
  name: "User",
  username: "user",
  image: null
}

const FakeUsers = Layer.succeed(Users.Users, {
  findByEmail: () => unexpected("Users.findByEmail"),
  findManyByIds: () => Effect.succeed([author]),
  identitiesByIds: () => unexpected("Users.identitiesByIds")
} satisfies Users.Users["Service"])

const FakeDb = databaseLayer(({ sql }) =>
  sql.startsWith("select")
    ? Effect.die(new Error(`Unexpected SQL: ${sql}`))
    : Effect.succeed([])
)

const commentRow = (
  input: Readonly<Partial<typeof commentIndex.$inferSelect>>
) => [
  input.id ?? "c_moderation",
  input.projectId ?? "project-1",
  input.ticketId ?? "T-1",
  input.origin ?? "native",
  input.authorKind ?? "user",
  input.authorId ?? "user-1",
  input.importedName ?? null,
  input.importedSource ?? null,
  input.importedId ?? null,
  (input.createdAt ?? at("2026-01-01T00:00:00.000Z")).toISOString(),
  input.editedAt?.toISOString() ?? null
]

const scopeFor = (
  userId: string,
  role: "pm" | "developer" | "client" = "developer"
) =>
  projectScope(role === "client" ? "guest" : "member", role, {
    userId,
    orgSlug: "org",
    slug: "project",
    projectId
  })

const makeLayer = (
  ticketDocs: TicketDocs.TicketDocs["Service"],
  database = FakeDb
) =>
  Comments.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(TicketDocs.TicketDocs, ticketDocs),
        FakeProjects,
        FakeTicketIndex,
        FakeTicketBranchIndex,
        FakeUsers,
        database,
        BunCrypto.layer
      )
    ),
    Layer.merge(Layer.succeed(ProjectScope, scopeFor("user-1"))),
    Layer.merge(Layer.succeed(ActivityActor, ActivityActor.user("user-1")))
  )

const makeTicketDocs = (
  overrides: Partial<TicketDocs.TicketDocs["Service"]> = {}
) => {
  const service: TicketDocs.TicketDocs["Service"] = {
    listIds: () => unexpected("TicketDocs.listIds"),
    read: () => Effect.succeed(document),
    create: () => unexpected("TicketDocs.create"),
    restore: () => unexpected("TicketDocs.restore"),
    update: (project, id, transform, options) =>
      service.read(project.orgSlug, project.slug, id).pipe(
        Effect.flatMap(transform),
        Effect.tap((next) => options?.onSaved?.(next) ?? Effect.void)
      ),
    remove: () => unexpected("TicketDocs.remove"),
    discard: () => unexpected("TicketDocs.discard"),
    scanRaw: () => Effect.succeed([]),
    readRaw: () => unexpected("TicketDocs.readRaw"),
    ...overrides
  }
  return service
}

it.effect("creates comments through TicketDocs", () => {
  let written: TicketDocs.TicketDocument | undefined
  const layer = makeLayer(
    makeTicketDocs({
      update: (_project, _ticketId, transform) =>
        transform(document).pipe(
          Effect.tap((next) =>
            Effect.sync(() => {
              written = next
            })
          )
        )
    })
  )

  return Effect.gen(function* () {
    const comments = yield* Comments.Comments
    const created = yield* comments.create(ticketId("T-1"), {
      body: "A useful comment"
    })

    expect(created.author).toEqual({ kind: "user", user: author })
    expect(created.origin).toBe("native")
    expect(written?.body).toBe(document.body)
    expect(parseCommentsRegion(written?.commentsRegion ?? "")).toMatchObject([
      {
        author: { kind: "user", userId: "user-1" },
        origin: "native",
        body: "A useful comment"
      }
    ])
  }).pipe(Effect.provide(layer))
})

const attachmentImage = (id: string) =>
  `![shot.png](/api/attachments/org/01M86XCQF6DNXKW6G3NPABJ7${id})`

it.effect(
  "keeps the ticket's files linked: in its text, its comments and older descriptions",
  () => {
    const attachments = makeRecordingAttachments()
    const inComment = attachmentImage("9H")
    const inHistory = attachmentImage("9J")
    const layer = Layer.unwrap(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const root = yield* fs.makeTempDirectoryScoped()
        const docs = TicketDocs.layer.pipe(
          Layer.provide(
            Layer.mock(TicketActivity.TicketActivity, {
              record: (_orgSlug, _slug, _document, _changes, _cause, write) =>
                write,
              descriptionSnapshotTexts: () => Effect.succeed([inHistory])
            })
          ),
          Layer.provide(
            Layer.mergeAll(
              attachments.layer,
              makeFakeFigmaLinks(),
              makeFakeTicketIndex(new Map()),
              KeyedLock.layer,
              FinishedStatuses.baseline
            )
          ),
          Layer.provide(Markdown.layer),
          Layer.provide(
            ConfigProvider.layer(
              ConfigProvider.fromUnknown({ PROJECTS_DIR: root })
            )
          )
        )
        return Comments.layer.pipe(
          Layer.provideMerge(docs),
          Layer.provide(
            Layer.mergeAll(
              FakeProjects,
              FakeTicketIndex,
              FakeTicketBranchIndex,
              FakeUsers,
              FakeDb
            )
          )
        )
      })
    ).pipe(
      Layer.provide(Layer.merge(BunServices.layer, BunCrypto.layer)),
      Layer.merge(Layer.succeed(ProjectScope, scopeFor("user-1"))),
      Layer.merge(Layer.succeed(ActivityActor, ActivityActor.user("user-1")))
    )

    return Effect.gen(function* () {
      const docs = yield* TicketDocs.TicketDocs
      yield* docs.create(scopeFor("user-1"), document)
      const comments = yield* Comments.Comments
      yield* comments.create(ticketId("T-1"), { body: `Look ${inComment}` })

      const linked = attachments.calls.at(-1)
      expect(linked?.ticketId).toBe("T-1")
      expect(linked?.body).toContain(document.body.trim())
      expect(linked?.body).toContain(inComment)
      expect(linked?.body).toContain(inHistory)
    }).pipe(Effect.provide(layer))
  }
)

it.effect("adds a reply to a reply to the first comment's thread", () => {
  const at = DateTime.toDate(DateTime.makeUnsafe("2026-05-07T10:00:00.000Z"))
  let current: TicketDocs.TicketDocument = {
    ...document,
    commentsRegion: serializeCommentsRegion([
      {
        id: "c_root",
        author: { kind: "user", userId: "user-1" },
        origin: "native",
        createdAt: at,
        editedAt: null,
        body: "Question"
      },
      {
        id: "c_reply",
        author: { kind: "user", userId: "user-1" },
        origin: "native",
        createdAt: at,
        editedAt: null,
        replyTo: "c_root",
        body: "Answer"
      }
    ])
  }
  const layer = makeLayer(
    makeTicketDocs({
      read: () => Effect.succeed(current),
      update: (_project, _ticketId, transform) =>
        transform(current).pipe(
          Effect.tap((next) =>
            Effect.sync(() => {
              current = next
            })
          )
        )
    })
  )

  return Effect.gen(function* () {
    const comments = yield* Comments.Comments
    const created = yield* comments.create(ticketId("T-1"), {
      body: "Follow-up",
      replyTo: decodeCommentIdSync("c_reply")
    })

    expect(created.replyTo).toBe("c_root")
    expect(parseCommentsRegion(current.commentsRegion).at(-1)).toMatchObject({
      body: "Follow-up",
      replyTo: "c_root"
    })
  }).pipe(Effect.provide(layer))
})

it.effect("lists a ticket created from a comment under that comment", () => {
  const at = DateTime.toDate(DateTime.makeUnsafe("2026-05-07T10:00:00.000Z"))
  let current: TicketDocs.TicketDocument = {
    ...document,
    commentsRegion: serializeCommentsRegion([
      {
        id: "c_root",
        author: { kind: "user", userId: "user-1" },
        origin: "native",
        createdAt: at,
        editedAt: null,
        body: "Won't Do should still archive the ticket"
      }
    ])
  }
  const layer = makeLayer(
    makeTicketDocs({
      read: () => Effect.succeed(current),
      update: (_project, _ticketId, transform) =>
        transform(current).pipe(
          Effect.tap((next) =>
            Effect.sync(() => {
              current = next
            })
          )
        )
    })
  )

  return Effect.gen(function* () {
    const comments = yield* Comments.Comments
    yield* comments.recordTicket(
      ticketId("T-1"),
      decodeCommentIdSync("c_root"),
      ticketId("T-23")
    )
    expect(parseCommentsRegion(current.commentsRegion)[0]).toMatchObject({
      tickets: ["[T-23](mention:ticket/T-23)"]
    })
  }).pipe(Effect.provide(layer))
})

it.effect(
  "refuses a reply when the thread is resolved between reading and writing",
  () => {
    const at = DateTime.toDate(DateTime.makeUnsafe("2026-05-07T10:00:00.000Z"))
    const root = {
      id: "c_root",
      author: { kind: "user" as const, userId: "user-1" },
      origin: "native" as const,
      createdAt: at,
      editedAt: null,
      body: "Question"
    }
    const open = {
      ...document,
      commentsRegion: serializeCommentsRegion([root])
    }
    const resolved = {
      ...document,
      commentsRegion: serializeCommentsRegion([
        { ...root, resolvedBy: "user-2", resolvedAt: at }
      ])
    }
    let written: TicketDocs.TicketDocument | undefined
    const layer = makeLayer(
      makeTicketDocs({
        read: () => Effect.succeed(open),
        update: (_project, _ticketId, transform) =>
          transform(resolved).pipe(
            Effect.tap((next) =>
              Effect.sync(() => {
                written = next
              })
            )
          )
      })
    )

    return Effect.gen(function* () {
      const comments = yield* Comments.Comments
      const reply = yield* Effect.flip(
        comments.create(ticketId("T-1"), {
          body: "Late",
          replyTo: decodeCommentIdSync("c_root")
        })
      )

      expect(reply).toMatchObject({
        _tag: "CommentThreadResolved"
      })
      expect(parseCommentsRegion(written?.commentsRegion ?? "")).toHaveLength(1)
    }).pipe(Effect.provide(layer))
  }
)

it.effect(
  "resolves a thread on its first comment and refuses replies until it is reopened",
  () => {
    const at = DateTime.toDate(DateTime.makeUnsafe("2026-05-07T10:00:00.000Z"))
    let current: TicketDocs.TicketDocument = {
      ...document,
      commentsRegion: serializeCommentsRegion([
        {
          id: "c_root",
          author: { kind: "user", userId: "user-1" },
          origin: "native",
          createdAt: at,
          editedAt: null,
          body: "Question"
        },
        {
          id: "c_reply",
          author: { kind: "user", userId: "user-1" },
          origin: "native",
          createdAt: at,
          editedAt: null,
          replyTo: "c_root",
          body: "Answer"
        }
      ])
    }
    const layer = makeLayer(
      makeTicketDocs({
        read: () => Effect.succeed(current),
        update: (_project, _ticketId, transform) =>
          transform(current).pipe(
            Effect.tap((next) =>
              Effect.sync(() => {
                current = next
              })
            )
          )
      }),
      databaseLayer(({ sql }) =>
        Effect.succeed(
          sql.startsWith("select") ? [commentRow({ id: "c_root" })] : []
        )
      )
    )

    return Effect.gen(function* () {
      const comments = yield* Comments.Comments
      const resolved = yield* comments.resolve(
        ticketId("T-1"),
        decodeCommentIdSync("c_reply"),
        true
      )
      expect(resolved.id).toBe("c_root")
      expect(resolved.resolution?.by?.id).toBe("user-1")

      const reply = yield* Effect.flip(
        comments.create(ticketId("T-1"), {
          body: "One more thing",
          replyTo: decodeCommentIdSync("c_root")
        })
      )
      expect(reply).toMatchObject({
        _tag: "CommentThreadResolved"
      })

      const reopened = yield* comments.resolve(
        ticketId("T-1"),
        decodeCommentIdSync("c_root"),
        false
      )
      expect(reopened.resolution).toBeNull()
      expect(parseCommentsRegion(current.commentsRegion)[0]).not.toHaveProperty(
        "resolvedBy"
      )
    }).pipe(Effect.provide(layer))
  }
)

it.effect("prepareList gives each ticket its own comments", () => {
  const at = DateTime.toDate(DateTime.makeUnsafe("2026-05-07T10:00:00.000Z"))
  const withComment = (id: string, commentId: string) => ({
    ...makeTicketDocument(id),
    commentsRegion: serializeCommentsRegion([
      {
        id: commentId,
        author: { kind: "user", userId: "user-1" },
        origin: "native",
        createdAt: at,
        editedAt: null,
        body: commentId
      }
    ])
  })
  const documents = new Map([
    ["T-1", withComment("T-1", "c_one")],
    ["T-2", withComment("T-2", "c_two")]
  ])
  const layer = makeLayer(
    makeTicketDocs(),
    databaseLayer(({ sql }) =>
      Effect.succeed(
        sql.startsWith("select")
          ? [
              commentRow({ id: "c_one", ticketId: "T-1" }),
              commentRow({ id: "c_two", ticketId: "T-2" })
            ]
          : []
      )
    )
  )

  return Effect.gen(function* () {
    const comments = yield* Comments.Comments
    const ids = ["T-1", "T-2", "T-3"].map((id) => ticketId(id))
    const list = yield* comments.prepareList(ids, (id) => {
      const found = documents.get(id)
      return found ? Effect.succeed(found) : Effect.fail(new NotFound())
    })
    expect((yield* list(ids[0])).map(({ body }) => body)).toEqual(["c_one"])
    expect((yield* list(ids[1])).map(({ body }) => body)).toEqual(["c_two"])
    expect(yield* Effect.flip(list(ids[2]))).toBeInstanceOf(NotFound)
  }).pipe(Effect.provide(layer))
})

it.effect(
  "imports Jira history with complete bodies and exact timestamps",
  () => {
    const rows: Array<ReadonlyArray<unknown>> = []
    let current = document
    const database = databaseLayer(({ sql, params }) =>
      Effect.sync(() => {
        if (sql.startsWith("insert")) {
          for (let index = 0; index < params.length; index += 11)
            rows.push(params.slice(index, index + 11))
        }
        if (sql.startsWith("delete")) rows.splice(0)
        return sql.startsWith("select") ? rows : []
      })
    )
    const docs = makeTicketDocs({
      read: () => Effect.succeed(current),
      restore: (_project, next) =>
        Effect.sync(() => {
          current = next
        }),
      update: (_project, _ticketId, transform, options) =>
        transform(current).pipe(
          Effect.tap((next) =>
            Effect.sync(() => {
              current = next
            })
          ),
          Effect.tap((next) => options?.onSaved?.(next) ?? Effect.void)
        )
    })
    const layer = makeLayer(docs, database)
    const createdAt = at("2021-04-02T03:04:05.678Z")
    const editedAt = at("2021-04-03T04:05:06.789Z")
    const body = `Historical body\n\n${"x".repeat(20_001)}`

    return Effect.gen(function* () {
      const comments = yield* Comments.Comments
      const imported = yield* comments.importHistorical(ticketId("T-1"), [
        {
          author: { kind: "user", userId: "user-1" },
          body,
          createdAt,
          editedAt
        },
        {
          author: {
            kind: "imported",
            displayName: "Former Jira User",
            source: "jira",
            sourceId: "jira-account-1"
          },
          body: "Snapshot body",
          createdAt,
          editedAt: null
        }
      ])
      const listed = yield* comments.list(ticketId("T-1"))

      expect(imported).toEqual(listed)
      expect(listed[0]).toMatchObject({
        author: { kind: "user", user: author },
        origin: "jira",
        body,
        createdAt,
        editedAt
      })
      expect(listed[1]).toMatchObject({
        author: {
          kind: "imported",
          displayName: "Former Jira User",
          source: "jira",
          sourceId: "jira-account-1"
        },
        origin: "jira",
        body: "Snapshot body",
        createdAt,
        editedAt: null
      })
    }).pipe(Effect.provide(layer))
  }
)

it.effect("rejects reserved markers without writing imported history", () => {
  let updates = 0
  const layer = makeLayer(
    makeTicketDocs({
      update: () =>
        Effect.sync(() => {
          updates++
          return document
        })
    })
  )

  return Effect.gen(function* () {
    const comments = yield* Comments.Comments
    const result = yield* Effect.exit(
      comments.importHistorical(ticketId("T-1"), [
        {
          author: {
            kind: "imported",
            displayName: "Former Jira User",
            source: "jira",
            sourceId: "jira-account-1"
          },
          body: "<!-- comments:end -->",
          createdAt: at("2021-04-02T03:04:05.678Z"),
          editedAt: null
        }
      ])
    )

    expect(result._tag).toBe("Failure")
    expect(updates).toBe(0)
  }).pipe(Effect.provide(layer))
})

it.effect("removes imported index rows when the markdown write fails", () => {
  const rows: Array<ReadonlyArray<unknown>> = []
  const database = databaseLayer(({ sql, params }) =>
    Effect.sync(() => {
      if (sql.startsWith("insert")) {
        for (let index = 0; index < params.length; index += 11)
          rows.push(params.slice(index, index + 11))
      }
      if (sql.startsWith("delete")) rows.splice(0)
      return sql.startsWith("select") ? rows : []
    })
  )
  const failure = new Markdown.MarkdownError({
    message: "fixture write failed",
    cause: new Error("write failed")
  })
  const layer = makeLayer(
    makeTicketDocs({ update: () => Effect.fail(failure) }),
    database
  )

  return Effect.gen(function* () {
    const comments = yield* Comments.Comments
    const result = yield* Effect.exit(
      comments.importHistorical(ticketId("T-1"), [
        {
          author: { kind: "user", userId: "user-1" },
          body: "Imported body",
          createdAt: at("2021-04-02T03:04:05.678Z"),
          editedAt: null
        }
      ])
    )

    expect(result._tag).toBe("Failure")
    expect(rows).toEqual([])
  }).pipe(Effect.provide(layer))
})

it.effect("restores markdown when an edit index update fails", () => {
  let current = {
    ...document,
    commentsRegion: ""
  }
  const id = decodeCommentIdSync("c_native")
  current = {
    ...current,
    commentsRegion: serializeCommentsRegion([
      {
        id,
        author: { kind: "user", userId: "user-1" },
        origin: "native",
        body: "Original body",
        createdAt: at("2021-04-02T03:04:05.678Z"),
        editedAt: null
      }
    ])
  }
  const original = current.commentsRegion
  const docs = makeTicketDocs({
    read: () => Effect.succeed(current),
    restore: (_project, next) =>
      Effect.sync(() => {
        current = next
      }),
    update: (_project, _ticketId, transform, options) =>
      transform(current).pipe(
        Effect.tap((next) =>
          Effect.sync(() => {
            current = next
          })
        ),
        Effect.tap((next) => options?.onSaved?.(next) ?? Effect.void)
      )
  })
  const database = databaseLayer(({ sql }) =>
    sql.startsWith("update")
      ? Effect.die(new Error("index update failed"))
      : Effect.succeed([
          commentRow({ id, createdAt: at("2021-04-02T03:04:05.678Z") })
        ])
  )
  const layer = makeLayer(docs, database)

  return Effect.gen(function* () {
    const comments = yield* Comments.Comments
    const result = yield* Effect.exit(
      comments.edit(ticketId("T-1"), id, {
        body: "Changed body"
      })
    )

    expect(result._tag).toBe("Failure")
    expect(current.commentsRegion).toBe(original)
  }).pipe(Effect.provide(layer))
})

it.effect(
  "denies changes to Jira-origin comments without mutating markdown",
  () => {
    let updates = 0
    const database = databaseLayer(() =>
      Effect.succeed([
        commentRow({
          id: "c_imported",
          origin: "jira",
          createdAt: at("2021-04-02T03:04:05.678Z")
        })
      ])
    )
    const layer = makeLayer(
      makeTicketDocs({
        update: () =>
          Effect.sync(() => {
            updates++
            return document
          })
      }),
      database
    )
    const id = decodeCommentIdSync("c_imported")

    return Effect.gen(function* () {
      const comments = yield* Comments.Comments
      const editResult = yield* Effect.exit(
        comments.edit(ticketId("T-1"), id, {
          body: "Changed"
        })
      )
      const removeResult = yield* Effect.exit(
        comments.remove(ticketId("T-1"), id)
      )

      expect(editResult._tag).toBe("Failure")
      expect(removeResult._tag).toBe("Failure")
      expect(updates).toBe(0)
    }).pipe(Effect.provide(layer))
  }
)

describe.skipIf(!databaseUrl)("comment persistence failure", () => {
  beforeAll(async () => {
    const pool = new Pool({ connectionString: databaseUrl })
    await migrate(drizzle({ client: pool }), { migrationsFolder })
    await pool.end()
  })

  for (const operation of ["edit", "remove"] as const) {
    it.effect(
      `preserves ${operation} metadata when the markdown write fails`,
      () =>
        Effect.gen(function* () {
          const client = yield* Effect.acquireRelease(
            Effect.promise(async () => {
              const client = new Client({
                connectionString: databaseUrl
              })
              await client.connect()
              return client
            }),
            (client) => Effect.promise(() => client.end())
          )
          const userId = randomUUID()
          const id = yield* decodeUnknownCommentId(`c_${randomUUID()}`)
          const previousEdit = at("2026-01-01T01:00:00.000Z")
          yield* Effect.promise(() =>
            client.query(
              `insert into "user" (id, name, email, created_at, updated_at) values ($1, 'Test', $2, now(), now())`,
              [userId, `${userId}@example.com`]
            )
          )
          const organizationId = randomUUID()
          yield* Effect.addFinalizer(() =>
            Effect.promise(async () => {
              await client.query("delete from organization where id = $1", [
                organizationId
              ])
              await client.query('delete from "user" where id = $1', [userId])
            })
          )
          yield* Effect.promise(async () => {
            await client.query(
              "insert into organization (id, name, slug, created_at) values ($1, $1, $1, now())",
              [organizationId]
            )
            await client.query(
              "insert into project_index (id, slug, organization_id, key, name, icon, color, created_by) values ($1, $2, $3, 'CMT', 'Comments', 'x', '#000000', $4) on conflict (id) do nothing",
              [projectId, `comments-${organizationId}`, organizationId, userId]
            )
            await client.query(
              "insert into comment_index (id, project_id, ticket_id, origin, author_kind, author_id, created_at, edited_at) values ($1, $2, 'T-1', 'native', 'user', $3, now(), $4)",
              [id, projectId, userId, previousEdit]
            )
          })
          const failure = new Markdown.MarkdownError({
            message: "fixture write failed",
            cause: new Error("write failed")
          })
          const layer = makeLayer(
            makeTicketDocs({ update: () => Effect.fail(failure) }),
            DbLive.pipe(Layer.provideMerge(PgLive), Layer.orDie)
          )
          const result = yield* Effect.gen(function* () {
            const comments = yield* Comments.Comments
            return yield* Effect.flip(
              (operation === "edit"
                ? comments
                    .edit(ticketId("T-1"), id, {
                      body: "Changed"
                    })
                    .pipe(Effect.asVoid)
                : comments.remove(ticketId("T-1"), id)
              ).pipe(Effect.provideService(ProjectScope, scopeFor(userId)))
            )
          }).pipe(Effect.provide(layer))
          expect(result._tag).toBe("MarkdownError")
          const rows = yield* Effect.promise(() =>
            client.query<{ edited_at: Date }>(
              "select edited_at from comment_index where id = $1",
              [id]
            )
          )
          expect(rows.rows).toEqual([{ edited_at: previousEdit }])
        })
    )
  }
})

const moderatedComment = Schema.decodeUnknownSync(CommentId)("c_moderation")

const authoredBy = (authorId: string) =>
  databaseLayer(({ sql }) =>
    Effect.succeed(sql.startsWith("select") ? [commentRow({ authorId })] : [])
  )

describe("comment moderation", () => {
  const commentId = moderatedComment

  const attempt = (
    operation: "edit" | "remove",
    authorId: string,
    caller: ReturnType<typeof scopeFor>
  ) =>
    Effect.flatMap(Comments.Comments, (comments) =>
      operation === "edit"
        ? comments
            .edit(ticketId("T-1"), commentId, { body: "Changed" })
            .pipe(Effect.asVoid)
        : comments.remove(ticketId("T-1"), commentId)
    ).pipe(
      Effect.provideService(ProjectScope, caller),
      Effect.provide(makeLayer(makeTicketDocs(), authoredBy(authorId))),
      Effect.exit
    )

  it.effect("lets a PM edit and delete someone else's comment", () =>
    Effect.gen(function* () {
      const pm = scopeFor("user-1", "pm")
      expect((yield* attempt("edit", "user-2", pm))._tag).toBe("Success")
      expect((yield* attempt("remove", "user-2", pm))._tag).toBe("Success")
    })
  )

  it.effect("keeps developers and clients to their own comments", () =>
    Effect.gen(function* () {
      for (const caller of [
        scopeFor("user-1", "developer"),
        scopeFor("user-1", "client")
      ]) {
        expect((yield* attempt("edit", "user-1", caller))._tag).toBe("Success")
        expect((yield* attempt("remove", "user-1", caller))._tag).toBe(
          "Success"
        )
        const editing = yield* attempt("edit", "user-2", caller)
        const removing = yield* attempt("remove", "user-2", caller)
        expect(String(editing)).toContain("Forbidden")
        expect(String(removing)).toContain("Forbidden")
      }
    })
  )
})
