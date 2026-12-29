// @effect-diagnostics nodeBuiltinImport:skip-file
import { randomUUID } from "node:crypto"
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import * as BunServices from "@effect/platform-bun/BunServices"
import { PgClient } from "@effect/sql-pg"
import { it } from "@effect/vitest"
import { type Db, DbLive, migrationsFolder } from "@pp/db"
import * as Access from "@pp/server-core/access/Access"
import { testUser } from "@pp/server-core/access/testing"
import * as TicketActivity from "@pp/server-core/activity/TicketActivity"
import * as Attachments from "@pp/server-core/attachments/Attachments"
import * as Docs from "@pp/server-core/docs/Docs"
import * as DocRooms from "@pp/server-core/docs/rooms/DocRooms"
import * as GroupDocs from "@pp/server-core/groups/GroupDocs"
import * as KeyedLock from "@pp/server-core/locks/KeyedLock"
import * as Markdown from "@pp/server-core/markdown/Markdown"
import * as SidebarPins from "@pp/server-core/pins/SidebarPins"
import * as OrgStorage from "@pp/server-core/storage/OrgStorage"
import * as S3Storage from "@pp/server-core/storage/S3Storage"
import * as Views from "@pp/server-core/views/Views"
import {
  ActivityActor,
  AppApi,
  Authentication,
  CurrentUser,
  Doc,
  type DocSpaceRef,
  DocSpaceSummary,
  DocTextHit,
  DocTree,
  PrepareAttachmentResult,
  SidebarPin
} from "@pp/shared"
import { drizzle } from "drizzle-orm/node-postgres"
import { migrate } from "drizzle-orm/node-postgres/migrator"
import * as ConfigProvider from "effect/ConfigProvider"
import type * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import { HttpRouter, HttpServer, HttpServerRequest } from "effect/http"
import { HttpApi, HttpApiBuilder } from "effect/http-api"
import * as Layer from "effect/Layer"
import * as Redacted from "effect/Redacted"
import * as Schema from "effect/Schema"
import * as Scope from "effect/Scope"
import { Pool } from "pg"
import { afterAll, beforeAll, beforeEach, describe, expect } from "vitest"

import { OrgAccessLive, ProjectAccessLive } from "../access/AccessMiddleware"
import { AttachmentsHandlerLive } from "../attachments/Handlers"
import { RequestValidationLive } from "../http/RequestValidation"
import { SidebarPinsHandlerLive } from "../pins/Handlers"
import { DocRoomEditorLive } from "./DocRoomEditor"
import { DocsHandlerLive } from "./DocsHandlers"

const databaseUrl = process.env.PROJECTPROJECT_TEST_DATABASE_URL

const TestApi = HttpApi.make(AppApi.identifier)
  .add(AppApi.groups.docs)
  .add(AppApi.groups.sidebarPins)
  .add(AppApi.groups.attachments)

type Services =
  | Access.Access
  | Attachments.Attachments
  | Db
  | DocRooms.DocRooms
  | Docs.Docs
  | Markdown.Markdown
  | SidebarPins.SidebarPins

const FakeAuthentication = Layer.succeed(Authentication, {
  sessionCookie: (httpEffect) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest
      const user = testUser(request.headers["x-user"] ?? "")
      return yield* httpEffect.pipe(
        Effect.provideService(CurrentUser, user),
        Effect.provideService(ActivityActor, ActivityActor.user(user.id))
      )
    })
})

const apiWith = (services: Context.Context<Services>) =>
  HttpRouter.toWebHandler(
    HttpApiBuilder.layer(TestApi).pipe(
      Layer.provide(
        Layer.mergeAll(
          DocsHandlerLive,
          SidebarPinsHandlerLive,
          AttachmentsHandlerLive
        )
      ),
      Layer.provide(Layer.merge(OrgAccessLive, ProjectAccessLive)),
      Layer.provide(Layer.succeedContext(services)),
      Layer.provide(RequestValidationLive),
      Layer.provide(FakeAuthentication),
      Layer.provideMerge(HttpServer.layerServices)
    )
  )

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Json))
const parseJson = Schema.decodeSync(Schema.fromJsonString(Schema.Json))
const decodeDoc = Schema.decodeUnknownSync(Doc)
const decodeTree = Schema.decodeUnknownSync(DocTree)
const decodeSpaces = Schema.decodeUnknownSync(Schema.Array(DocSpaceSummary))
const decodeHits = Schema.decodeUnknownSync(Schema.Array(DocTextHit))
const decodePin = Schema.decodeUnknownSync(SidebarPin)
const decodePins = Schema.decodeUnknownSync(Schema.Array(SidebarPin))
const decodePrepared = Schema.decodeUnknownSync(PrepareAttachmentResult)

const personal = { kind: "personal" } satisfies DocSpaceRef
const general = { kind: "general" } satisfies DocSpaceRef
const project = (projectSlug: string) =>
  ({ kind: "project", projectSlug }) satisfies DocSpaceRef

const slugOf = (space: DocSpaceRef) =>
  space.kind === "project" ? space.projectSlug : null

const moveBody = (space: DocSpaceRef, parentId: string | null = null) => ({
  parentId,
  targetSpace: space.kind,
  targetProjectSlug: slugOf(space)
})

describe.skipIf(!databaseUrl)("doc spaces", () => {
  const root = mkdtempSync(join(tmpdir(), "projectproject-doc-spaces-"))
  const organizations: Array<string> = []
  const objects = new Set<string>()
  let pool: Pool
  const scope = Scope.makeUnsafe()
  let services: Context.Context<Services>
  let api: ReturnType<typeof apiWith>
  let org = ""
  const user = (name: string) => `${org}-${name}`

  beforeAll(async () => {
    if (!databaseUrl) throw new Error("Test database URL is required")
    const url = new URL(databaseUrl)
    if (
      !["127.0.0.1", "localhost"].includes(url.hostname) ||
      !url.pathname.startsWith("/projectproject_effect_v4_")
    )
      throw new Error("Test requires an isolated local database")
    pool = new Pool({ connectionString: databaseUrl })
    await migrate(drizzle({ client: pool }), { migrationsFolder })
    services = await Layer.buildWithScope(
      Layer.mergeAll(SidebarPins.layer, DocRooms.layer, Attachments.layer).pipe(
        Layer.provideMerge(Layer.merge(Access.layer, Docs.layer)),
        Layer.provide(DocRoomEditorLive),
        Layer.provide(GroupDocs.layer),
        Layer.provide(TicketActivity.layer),
        Layer.provide(Views.layer),
        Layer.provide(KeyedLock.layer),
        Layer.provideMerge(Markdown.layer),
        Layer.provideMerge(DbLive),
        Layer.provide(PgClient.layer({ url: Redacted.make(databaseUrl) })),
        Layer.provide(
          Layer.mock(OrgStorage.OrgStorage, {
            requireConnection: () =>
              Effect.succeed({
                endpoint: "https://s3.example.test",
                bucket: "bucket",
                region: "auto",
                keyPrefix: null,
                forcePathStyle: true,
                accessKeyId: "test",
                secretAccessKey: "test"
              })
          })
        ),
        Layer.provide(
          Layer.mock(S3Storage.S3Storage, {
            presignPut: (_, key) =>
              Effect.sync(() => {
                objects.add(key)
                return `https://s3.example.test/${key}`
              }),
            presignGet: (_, key) =>
              Effect.succeed(`https://s3.example.test/${key}`),
            headObject: () =>
              Effect.succeed({
                byteSize: 10,
                contentType: "image/png",
                contentHash: null
              }),
            deleteObject: (_, key) =>
              Effect.sync(() => {
                objects.delete(key)
              })
          })
        ),
        Layer.provide(
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({ PROJECTS_DIR: root })
          )
        ),
        Layer.provide(Layer.merge(BunServices.layer, BunCrypto.layer)),
        Layer.orDie
      ),
      scope
    ).pipe(Effect.runPromise)
    api = apiWith(services)
  })

  beforeEach(async () => {
    org = `spaces-${randomUUID().slice(0, 8)}`
    organizations.push(org)
    await pool.query(
      "INSERT INTO organization (id,name,slug,created_at) VALUES ($1,$1,$1,now())",
      [org]
    )
    for (const [name, role] of [
      ["owner", "owner"],
      ["ada", "member"],
      ["bob", "member"],
      ["guest", "guest"]
    ] as const) {
      await pool.query(
        'INSERT INTO "user" (id,name,email,created_at,updated_at) VALUES ($1,$1,$2,now(),now())',
        [user(name), `${user(name)}@example.test`]
      )
      await pool.query(
        "INSERT INTO member (id,organization_id,user_id,role,created_at) VALUES ($1,$2,$1,$3,now())",
        [user(name), org, role]
      )
    }
    for (const [slug, key, role] of [
      ["alpha", "A", "pm"],
      ["beta", "B", "developer"],
      ["readonly", "R", "client"]
    ]) {
      const id = randomUUID()
      await pool.query(
        "INSERT INTO project_index (id,organization_id,slug,key,name,icon,color,created_by) VALUES ($1,$2,$3,$4,$3,'folder','#3b82f6',$5)",
        [id, org, slug, key, user("ada")]
      )
      await pool.query(
        "INSERT INTO project_member (project_id,organization_id,user_id,role_id) VALUES ($1,$2,$3,$4)",
        [id, org, user("ada"), role]
      )
    }
  })

  afterAll(async () => {
    await api?.dispose()
    await Scope.close(scope, Exit.void).pipe(Effect.runPromise)
    rmSync(root, { recursive: true, force: true })
    if (!pool) return
    try {
      await pool.query("DELETE FROM organization WHERE id = any($1)", [
        organizations
      ])
      await pool.query(`DELETE FROM "user" WHERE id like any($1)`, [
        organizations.map((id) => `${id}-%`)
      ])
    } finally {
      await pool.end()
    }
  })

  const send = (
    name: string,
    method: string,
    path: string,
    body?: Schema.Json
  ) =>
    Effect.promise(async () => {
      const headers = new Headers({
        cookie: "better-auth.session_token=t",
        "x-user": user(name)
      })
      if (body !== undefined) headers.set("content-type", "application/json")
      const response = await api.handler(
        new Request(`http://localhost/orgs/${org}${path}`, {
          method,
          headers,
          body: body === undefined ? null : encodeJson(body)
        }),
        services
      )
      const text = await response.text()
      return {
        status: response.status,
        body: text === "" ? null : parseJson(text)
      }
    })

  const ok = (name: string, method: string, path: string, body?: Schema.Json) =>
    Effect.map(send(name, method, path, body), (response) => {
      expect(response.status, `${method} ${path}`).toBeLessThan(300)
      return response.body
    })

  const statusOf = (
    name: string,
    method: string,
    path: string,
    body?: Schema.Json
  ) => Effect.map(send(name, method, path, body), ({ status }) => status)

  const create = (
    space: DocSpaceRef,
    title: string,
    options: Readonly<{ parentId?: string; content?: string }> = {}
  ) =>
    Effect.map(
      ok("ada", "POST", "/docs", {
        parentId: options.parentId ?? null,
        title,
        content: options.content ?? "",
        space: space.kind,
        projectSlug: slugOf(space)
      }),
      decodeDoc
    )

  const move = (id: string, space: DocSpaceRef, parentId?: string) =>
    Effect.map(
      ok("ada", "POST", `/docs/${id}/move`, moveBody(space, parentId)),
      decodeDoc
    )

  const read = (name: string, id: string) =>
    Effect.map(ok(name, "GET", `/docs/${id}`), decodeDoc)

  const list = (name: string, query = "") =>
    Effect.map(ok(name, "GET", `/docs${query}`), (body) =>
      decodeTree(body)
        .docs.map((doc) => doc.title)
        .toSorted()
    )

  const fileIn = (space: DocSpaceRef, path: string, owner = "ada") => {
    const base = {
      personal: ["personal", org, user(owner)],
      general: ["orgs", org],
      project: ["orgs", org, "projects", slugOf(space) ?? ""]
    }[space.kind]
    return join(root, ...base, "docs", path)
  }

  const inServices = <A, E>(effect: Effect.Effect<A, E, Services>) =>
    Effect.suspend(() => Effect.provideContext(effect, services))

  it.live("keeps each kind of doc in its own directory", () =>
    Effect.gen(function* () {
      yield* create(personal, "Diary")
      const handbook = yield* create(general, "Handbook")
      yield* create(general, "Holidays", { parentId: handbook.id })
      yield* create(project("alpha"), "Spec")
      expect(
        [
          fileIn(personal, "diary.md"),
          fileIn(general, "handbook/holidays.md"),
          fileIn(project("alpha"), "spec.md")
        ].map((file) => existsSync(file))
      ).toEqual([true, true, true])
    })
  )

  it.live("lists only the spaces and docs each person may read", () =>
    Effect.gen(function* () {
      yield* create(personal, "Ada's diary")
      yield* create(general, "Handbook")
      yield* create(project("alpha"), "Spec")
      expect(decodeSpaces(yield* ok("ada", "GET", "/docs/spaces"))).toEqual([
        { kind: "personal", docCount: 1, canWrite: true },
        { kind: "general", docCount: 1, canWrite: true },
        { ...project("alpha"), docCount: 1, canWrite: true },
        { ...project("beta"), docCount: 0, canWrite: true },
        { ...project("readonly"), docCount: 0, canWrite: false }
      ])
      expect(yield* list("ada")).toEqual(["Ada's diary", "Handbook", "Spec"])
      expect(yield* list("ada", "?space=general")).toEqual(["Handbook"])
      expect(yield* list("ada", "?projectSlug=alpha")).toEqual(["Spec"])
      expect(yield* list("bob")).toEqual(["Handbook"])
      expect(yield* list("owner")).toEqual(["Handbook", "Spec"])
      expect(yield* list("guest")).toEqual([])
    })
  )

  it.live.each(["owner", "bob", "guest"])(
    "hides a personal doc from the org's %s in every request",
    (name) =>
      Effect.gen(function* () {
        const diary = yield* create(personal, "Diary", { content: "secret" })
        const at = `/docs/${diary.id}`
        const statuses = yield* Effect.all([
          statusOf(name, "GET", at),
          statusOf(name, "GET", `${at}/room-snapshot`),
          statusOf(name, "PUT", at, { content: "mine" }),
          statusOf(name, "POST", `${at}/rename`, { title: "Mine" }),
          statusOf(name, "POST", `${at}/move`, moveBody(general)),
          statusOf(name, "POST", `${at}/pin`, { pinned: true }),
          statusOf(name, "PUT", `/pins/docs/${diary.id}`),
          statusOf(name, "DELETE", at)
        ])
        expect(new Set(statuses)).toEqual(new Set([404]))
        const hits = yield* ok(name, "GET", "/docs/text-search?q=secret")
        expect(hits).toEqual([])
        expect((yield* read("ada", diary.id)).content).toBe("secret")
      })
  )

  it.live("keeps guests out of general docs", () =>
    Effect.gen(function* () {
      const handbook = yield* create(general, "Handbook")
      const draft = { parentId: null, title: "Mine", content: "" }
      expect(
        yield* Effect.all([
          statusOf("guest", "GET", `/docs/${handbook.id}`),
          statusOf("guest", "POST", "/docs", { ...draft, space: "general" }),
          statusOf("guest", "POST", "/docs", { ...draft, space: "personal" })
        ])
      ).toEqual([404, 404, 404])
    })
  )

  it.live("lets a client read a project's docs but not change them", () =>
    Effect.gen(function* () {
      const spec = yield* create(project("beta"), "Spec")
      yield* Effect.promise(() =>
        pool.query(
          "UPDATE project_member SET role_id = 'client' WHERE organization_id = $1 AND project_id = (SELECT id FROM project_index WHERE organization_id = $1 AND slug = 'beta')",
          [org]
        )
      )
      const handbook = yield* create(general, "Handbook")
      const at = `/docs/${spec.id}`
      expect((yield* read("ada", spec.id)).canWrite).toBe(false)
      const statuses = yield* Effect.all([
        statusOf("ada", "PUT", at, { content: "" }),
        statusOf("ada", "POST", `${at}/rename`, { title: "Mine" }),
        statusOf("ada", "POST", `${at}/move`, moveBody(general)),
        statusOf("ada", "POST", `${at}/pin`, { pinned: true }),
        statusOf("ada", "DELETE", at),
        statusOf(
          "ada",
          "POST",
          `/docs/${handbook.id}/move`,
          moveBody(project("readonly"))
        )
      ])
      expect(new Set(statuses)).toEqual(new Set([403]))
    })
  )

  it.live("edits, renames, searches and deletes docs outside projects", () =>
    Effect.gen(function* () {
      for (const space of [personal, general]) {
        const created = yield* create(space, "Draft")
        yield* ok("ada", "PUT", `/docs/${created.id}`, {
          content: "About zebrafish."
        })
        yield* ok("ada", "POST", `/docs/${created.id}/rename`, {
          title: "Final"
        })
        expect(readFileSync(fileIn(space, "final.md"), "utf8")).toContain(
          "About zebrafish."
        )
        const hits = yield* ok(
          "ada",
          "GET",
          `/docs/text-search?q=zebrafish&space=${space.kind}`
        )
        expect(decodeHits(hits)).toMatchObject([{ id: created.id, space }])
        yield* ok("ada", "DELETE", `/docs/${created.id}`)
        expect(existsSync(fileIn(space, "final.md"))).toBe(false)
      }
    })
  )

  it.live("pins general docs as cards, and refuses personal ones", () =>
    Effect.gen(function* () {
      const handbook = yield* create(general, "Handbook")
      const diary = yield* create(personal, "Diary")
      yield* ok("ada", "POST", `/docs/${handbook.id}/pin`, { pinned: true })
      expect((yield* read("bob", handbook.id)).pinned).toBe(true)
      expect(
        yield* statusOf("ada", "POST", `/docs/${diary.id}/pin`, {
          pinned: true
        })
      ).toBe(403)
    })
  )

  it.live.each([
    { from: personal, to: general },
    { from: personal, to: project("alpha") },
    { from: project("alpha"), to: project("beta") },
    { from: general, to: project("alpha") },
    { from: general, to: personal }
  ])(
    "moves a doc and everything under it from $from.kind to $to.kind",
    ({ from, to }) =>
      Effect.gen(function* () {
        const shelf = yield* create(to, "Shelf")
        const guide = yield* create(from, "Guide", { content: "guide" })
        const chapter = yield* create(from, "Chapter", {
          parentId: guide.id,
          content: "chapter"
        })
        const snapshot = yield* ok(
          "ada",
          "GET",
          `/docs/${chapter.id}/room-snapshot`
        )

        const moved = yield* move(guide.id, to, shelf.id)

        expect(moved).toMatchObject({
          id: guide.id,
          parentId: shelf.id,
          space: to,
          content: "guide"
        })
        expect(yield* read("ada", chapter.id)).toMatchObject({
          parentId: guide.id,
          space: to,
          content: "chapter"
        })
        expect(existsSync(fileIn(to, "shelf/guide/chapter.md"))).toBe(true)
        expect(existsSync(fileIn(from, "guide.md"))).toBe(false)
        expect(existsSync(fileIn(from, "guide"))).toBe(false)
        expect(
          yield* ok("ada", "GET", `/docs/${chapter.id}/room-snapshot`)
        ).toEqual(snapshot)
      })
  )

  it.live(
    "qualifies ticket mentions when a project doc moves to another space",
    () =>
      Effect.gen(function* () {
        const parent = yield* create(project("alpha"), "Parent", {
          content:
            "See [AL-1](mention:ticket/AL-1), [AL-1](mention:comment/AL-1/c1), [BE-2](mention:ticket/beta/BE-2) and [@Ada](mention:user/u1)."
        })
        const child = yield* create(project("alpha"), "Child", {
          parentId: parent.id,
          content: "Child [AL-3](mention:ticket/AL-3)."
        })
        const sibling = yield* create(project("alpha"), "Sibling")
        yield* move(parent.id, project("alpha"), sibling.id)
        expect(
          decodeDoc(yield* ok("ada", "GET", `/docs/${parent.id}`)).content
        ).toContain("[AL-1](mention:ticket/AL-1)")
        const moved = yield* move(parent.id, personal)
        expect(moved.content).toBe(
          "See [AL-1](mention:ticket/alpha/AL-1), [AL-1](mention:comment/alpha/AL-1/c1), [BE-2](mention:ticket/beta/BE-2) and [@Ada](mention:user/u1)."
        )
        expect(
          decodeDoc(yield* ok("ada", "GET", `/docs/${child.id}`)).content
        ).toBe("Child [AL-3](mention:ticket/alpha/AL-3).")
      })
  )

  it.live("takes a free name when the target space already has the doc's", () =>
    Effect.gen(function* () {
      yield* create(general, "Guide")
      const mine = yield* create(personal, "Guide", { content: "mine" })
      yield* move(mine.id, general)
      expect(readFileSync(fileIn(general, "guide-2.md"), "utf8")).toContain(
        "mine"
      )
    })
  )

  it.live("refuses a move that is too deep or under a doc elsewhere", () =>
    Effect.gen(function* () {
      const top = yield* create(general, "Top")
      const middle = yield* create(general, "Middle", { parentId: top.id })
      const guide = yield* create(personal, "Guide")
      yield* create(personal, "Chapter", { parentId: guide.id })
      const at = `/docs/${guide.id}/move`
      expect(
        yield* statusOf("ada", "POST", at, moveBody(general, middle.id))
      ).toBe(409)
      expect(
        yield* statusOf("ada", "POST", at, moveBody(project("alpha"), top.id))
      ).toBe(404)
      expect(existsSync(fileIn(personal, "guide/chapter.md"))).toBe(true)
    })
  )

  it.live("saves an open room's edits to where the doc has moved", () =>
    Effect.gen(function* () {
      const guide = yield* create(personal, "Guide", { content: "Before." })
      yield* inServices(
        Effect.gen(function* () {
          const access = yield* Access.Access
          const rooms = yield* DocRooms.DocRooms
          const asAda = Effect.provideService(
            CurrentUser,
            testUser(user("ada"))
          )
          const { space } = yield* access.doc(org, guide.id).pipe(asAda)
          const session = yield* rooms.join(
            space,
            guide.id,
            { userId: user("ada"), canWrite: true },
            { send: () => {}, close: () => {} }
          )
          yield* move(guide.id, general)
          yield* ok("bob", "PUT", `/docs/${guide.id}`, { content: "After." })
          yield* session.leave
        })
      )
      expect(readFileSync(fileIn(general, "guide.md"), "utf8")).toContain(
        "After."
      )
      expect(existsSync(fileIn(personal, "guide.md"))).toBe(false)
    })
  )

  const upload = (space: "personal" | "general") =>
    Effect.gen(function* () {
      const prepared = decodePrepared(
        yield* ok("ada", "POST", "/attachments/prepare", {
          filename: "shot.png",
          contentType: "image/png",
          byteSize: 10,
          space
        })
      )
      yield* ok("ada", "POST", `/attachments/${prepared.id}/commit`)
      return { id: prepared.id, markdown: `![shot](${prepared.url})` }
    })

  const canOpen = (name: string, id: string) =>
    inServices(
      Effect.gen(function* () {
        const attachments = yield* Attachments.Attachments
        return yield* attachments.resolveForServing(org, id)
      }).pipe(
        Effect.provideService(CurrentUser, testUser(user(name))),
        Effect.isSuccess
      )
    )

  const readersOf = (id: string) =>
    Effect.filter(["owner", "ada", "bob", "guest"], (name) => canOpen(name, id))

  it.live("shows a personal doc's image to its owner until it's moved", () =>
    Effect.gen(function* () {
      const image = yield* upload("personal")
      const diary = yield* create(personal, "Diary", {
        content: image.markdown
      })
      expect(yield* readersOf(image.id)).toEqual(["ada"])
      yield* move(diary.id, general)
      expect(yield* readersOf(image.id)).toEqual(["owner", "ada", "bob"])
      yield* move(diary.id, project("alpha"))
      expect(yield* readersOf(image.id)).toEqual(["owner", "ada"])
    })
  )

  it.live("leaves an image where another doc still uses it", () =>
    Effect.gen(function* () {
      const image = yield* upload("general")
      yield* create(general, "Handbook", { content: image.markdown })
      const copy = yield* create(general, "Copy", { content: image.markdown })
      yield* move(copy.id, personal)
      expect(yield* readersOf(image.id)).toEqual(["owner", "ada", "bob"])
    })
  )

  it.live("only lets the uploader commit an upload", () =>
    Effect.gen(function* () {
      const prepared = decodePrepared(
        yield* ok("ada", "POST", "/attachments/prepare", {
          filename: "shot.png",
          contentType: "image/png",
          byteSize: 10,
          space: "general"
        })
      )
      const commit = `/attachments/${prepared.id}/commit`
      expect(yield* statusOf("bob", "POST", commit)).toBe(404)
      expect(yield* statusOf("ada", "POST", commit)).toBe(200)
    })
  )

  it.live("reaps an image only once no doc uses it", () =>
    Effect.gen(function* () {
      const image = yield* upload("personal")
      const diary = yield* create(personal, "Diary", {
        content: image.markdown
      })
      yield* move(diary.id, general)
      const reap = Effect.gen(function* () {
        yield* Effect.promise(() =>
          pool.query(
            "UPDATE attachment_index SET orphaned_at = now() - interval '30 days' WHERE id = $1 AND status = 'orphaned'",
            [image.id]
          )
        )
        yield* inServices(
          Effect.flatMap(Attachments.Attachments, (service) =>
            service.reapOnce()
          )
        )
        return [...objects].some((key) => key.includes(image.id))
      })
      expect(yield* reap).toBe(true)
      yield* ok("ada", "DELETE", `/docs/${diary.id}`)
      expect(yield* reap).toBe(false)
    })
  )

  const pinsOf = (name: string) =>
    Effect.map(ok(name, "GET", "/pins"), (body) =>
      decodePins(body).map((pin) => [pin.projectSlug, pin.ref])
    )

  it.live("pins and unpins docs outside projects", () =>
    Effect.gen(function* () {
      const diary = yield* create(personal, "Diary")
      const handbook = yield* create(general, "Handbook")
      const pinned = decodePin(
        yield* ok("ada", "PUT", `/pins/docs/${diary.id}`)
      )
      expect(pinned).toMatchObject({
        projectSlug: null,
        doc: { title: "Diary", space: personal }
      })
      yield* ok("ada", "PUT", `/pins/docs/${handbook.id}`)
      expect(yield* pinsOf("ada")).toEqual([
        [null, handbook.id],
        [null, diary.id]
      ])
      yield* ok("ada", "DELETE", `/pins/docs/${diary.id}`)
      expect(yield* pinsOf("ada")).toEqual([[null, handbook.id]])
      expect(yield* pinsOf("bob")).toEqual([])
    })
  )

  it.live("keeps a doc's sidebar pin when the doc moves", () =>
    Effect.gen(function* () {
      const handbook = yield* create(general, "Handbook")
      yield* ok("ada", "PUT", `/pins/docs/${handbook.id}`)
      yield* ok("bob", "PUT", `/pins/docs/${handbook.id}`)
      yield* move(handbook.id, project("alpha"))
      expect(yield* pinsOf("ada")).toEqual([["alpha", handbook.id]])
      expect(yield* pinsOf("bob")).toEqual([])
      yield* move(handbook.id, personal)
      expect(yield* pinsOf("ada")).toEqual([[null, handbook.id]])
      expect(yield* pinsOf("bob")).toEqual([])
    })
  )

  const rebuild = inServices(Docs.rebuildAllDocIndexes)

  it.live("rebuilds every space's index from its files", () =>
    Effect.gen(function* () {
      const spaces = [personal, general, project("alpha")]
      const created = yield* Effect.forEach(spaces, (space) =>
        create(space, "Guide", { content: space.kind })
      )
      yield* Effect.promise(() =>
        pool.query("DELETE FROM doc_space WHERE organization_id = $1", [org])
      )
      expect(yield* list("ada")).toEqual([])
      yield* rebuild
      expect(
        yield* Effect.forEach(created, ({ id }) =>
          Effect.map(read("ada", id), ({ space, content }) => [space, content])
        )
      ).toEqual(spaces.map((space) => [space, space.kind]))
    })
  )

  it.live("gives a file copied into another space an id of its own", () =>
    Effect.gen(function* () {
      const original = yield* create(personal, "Guide", { content: "mine" })
      const copy = fileIn(project("alpha"), "guide.md")
      mkdirSync(dirname(copy), { recursive: true })
      cpSync(fileIn(personal, "guide.md"), copy)
      yield* rebuild
      expect((yield* read("ada", original.id)).space).toEqual(personal)
      expect(yield* list("ada")).toEqual(["Guide", "Guide"])
    })
  )

  it.live("follows a file moved by hand into another space", () =>
    Effect.gen(function* () {
      const guide = yield* create(general, "Guide")
      yield* ok("ada", "PUT", `/pins/docs/${guide.id}`)
      const target = fileIn(project("alpha"), "guide.md")
      mkdirSync(dirname(target), { recursive: true })
      renameSync(fileIn(general, "guide.md"), target)
      yield* rebuild
      expect((yield* read("ada", guide.id)).space).toEqual(project("alpha"))
      expect(yield* pinsOf("ada")).toEqual([["alpha", guide.id]])
    })
  )
})
