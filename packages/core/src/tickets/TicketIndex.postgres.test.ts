// @effect-diagnostics-next-line nodeBuiltinImport:off
import { randomUUID } from "node:crypto"

import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import { it } from "@effect/vitest"
import { DbLive, PgLive } from "@pp/db"
import {
  CommentId,
  DueFilterValue,
  matchesTicketQuery,
  statusPhaseLookup,
  type TicketViewer,
  GroupId,
  UserId,
  encodeCursor,
  padNumericIdSort,
  ProjectScope,
  TagName,
  type ParentFilter,
  type TicketFilter,
  type TicketSort,
  TypeKey,
  EPIC_TYPE,
  TicketRank
} from "@pp/shared"
import * as DateTime from "effect/DateTime"
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import * as Layer from "effect/Layer"
import * as Schema from "effect/Schema"
import { Client } from "pg"
import { describe, expect } from "vitest"

import { projectScope } from "../access/testing"
import * as Comments from "../comments/Comments"
import { serializeCommentsRegion } from "../comments/comments-region"
import * as TicketBranchIndex from "../git/TicketBranchIndex"
import * as ProjectMembers from "../projects/ProjectMembers"
import * as Projects from "../projects/Projects"
import * as Users from "../users/Users"
import * as TicketIndexServices from "./indexLayer"
import { TICKET_ORDER_KEY_SEPARATOR } from "./indexSql"
import * as MyTickets from "./MyTickets"
import {
  isoDate,
  makeFakeAttachments,
  makeTicketDocument,
  ticketId,
  ticketStatus,
  unexpected
} from "./testing"
import * as TicketDocs from "./TicketDocs"
import * as TicketIndex from "./TicketIndex"
import * as TicketIndexMaintenance from "./TicketIndexMaintenance"
import * as TicketIndexWriter from "./TicketIndexWriter"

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

const commentId = Schema.decodeUnknownSync(CommentId)
const userIdSchema = Schema.decodeUnknownSync(UserId)
const tagName = Schema.decodeUnknownSync(TagName)

const FakeTicketDocs = Layer.succeed(TicketDocs.TicketDocs, {
  listIds: () => unexpected("TicketDocs.listIds"),
  read: () => unexpected("TicketDocs.read"),
  create: () => unexpected("TicketDocs.create"),
  restore: () => unexpected("TicketDocs.restore"),
  update: () => unexpected("TicketDocs.update"),
  remove: () => unexpected("TicketDocs.remove"),
  discard: () => unexpected("TicketDocs.discard"),
  scanRaw: () => Effect.succeed([]),
  readRaw: () => unexpected("TicketDocs.readRaw")
} satisfies TicketDocs.TicketDocs["Service"])

const defaultRepository = { repoId: "repo-1", isDefault: true }

const DatabaseLive = DbLive.pipe(Layer.provideMerge(PgLive))
const TestLayer = Layer.mergeAll(
  TicketIndexServices.layer.pipe(Layer.provide(FakeTicketDocs)),
  TicketBranchIndex.layer
).pipe(Layer.provide(DatabaseLive))

const indexedDocument = (
  id: string,
  overrides: Partial<TicketDocs.TicketDocument> = {}
) =>
  makeTicketDocument(id, {
    createdBy: "test-user",
    createdAt: isoDate("2026-01-01T00:00:00.000Z"),
    updatedBy: "test-user",
    updatedAt: isoDate("2026-01-01T00:00:00.000Z"),
    body: "# Restored ticket\n",
    ...overrides
  })

const rebuiltDocument = indexedDocument("T-41", { title: "Restored ticket" })

const RebuildTicketDocs = Layer.succeed(TicketDocs.TicketDocs, {
  listIds: () => Effect.succeed([rebuiltDocument.id]),
  read: () => Effect.succeed(rebuiltDocument),
  create: () => unexpected("TicketDocs.create"),
  restore: () => unexpected("TicketDocs.restore"),
  update: () => unexpected("TicketDocs.update"),
  remove: () => unexpected("TicketDocs.remove"),
  discard: () => unexpected("TicketDocs.discard"),
  scanRaw: () => Effect.succeed([]),
  readRaw: () => unexpected("TicketDocs.readRaw")
} satisfies TicketDocs.TicketDocs["Service"])

const RebuildTestLayer = TicketIndexServices.layer.pipe(
  Layer.provide(RebuildTicketDocs),
  Layer.provide(DatabaseLive)
)

const stackedDocument: TicketDocs.TicketDocument = {
  ...rebuiltDocument,
  id: ticketId("T-7"),
  branch: "api",
  stack: [{ branch: "ui", base: "api", pr: 8, prState: "open" }]
}

const StackRebuildTestLayer = TicketIndexServices.layer.pipe(
  Layer.provide(
    Layer.succeed(TicketDocs.TicketDocs, {
      listIds: () => Effect.succeed([stackedDocument.id]),
      read: () => Effect.succeed(stackedDocument),
      create: () => unexpected("TicketDocs.create"),
      restore: () => unexpected("TicketDocs.restore"),
      update: () => unexpected("TicketDocs.update"),
      remove: () => unexpected("TicketDocs.remove"),
      discard: () => unexpected("TicketDocs.discard"),
      scanRaw: () => Effect.succeed([]),
      readRaw: () => unexpected("TicketDocs.readRaw")
    } satisfies TicketDocs.TicketDocs["Service"])
  ),
  Layer.provide(DatabaseLive)
)

const withClient = <A>(use: (client: Client) => Promise<A>) =>
  Effect.tryPromise(async () => {
    const client = new Client({ connectionString: databaseUrl })
    await client.connect()
    try {
      return await use(client)
    } finally {
      await client.end()
    }
  }).pipe(Effect.orDie)

const seedRebuildProject = Effect.gen(function* () {
  const organizationId = `rebuild-${randomUUID()}`
  yield* withClient(async (client) => {
    await client.query(
      "insert into organization (id, name, slug, created_at) values ($1, $1, $1, now())",
      [organizationId]
    )
    await client.query(
      "insert into project_index (id, slug, organization_id, key, name, icon, color, created_by, created_at) values ($1, $2, $2, 'T', 'Test', 'folder', 'blue', 'test-user', now())",
      [randomUUID(), organizationId]
    )
  })
  yield* Effect.addFinalizer(() =>
    withClient((client) =>
      client.query("delete from organization where id = $1", [organizationId])
    )
  )
  return organizationId
})

const inDays = (days: number) =>
  DateTime.formatIsoDateUtc(DateTime.add(DateTime.nowUnsafe(), { days }))

const idsOf = (list: ReadonlyArray<{ readonly id: string }>) =>
  list.map((ticket) => ticket.id)

const summarize = (sections: TicketIndex.TicketIndexSections) =>
  Object.fromEntries(
    [...sections].map(([key, section]) => [
      key,
      {
        ...section.counts,
        ids: section.entries.map(({ entry }) => entry.id)
      }
    ])
  )

const ticketIds = (matches: ReadonlyArray<Readonly<{ ticketId: string }>>) =>
  matches.map((match) => match.ticketId).toSorted()

const sprintSection = (id: string) => ({
  key: id,
  members: { sprints: [id], tickets: [], outsideSprints: null }
})

describe.skipIf(!databaseUrl)("TicketIndex Postgres", () => {
  it.effect("reserves unique ticket numbers under concurrency", () =>
    Effect.gen(function* () {
      const suffix = randomUUID()
      const organizationId = `ticket-index-test-${suffix}`
      const orgSlug = `ticket-index-test-${suffix}`
      const projectSlug = `ticket-index-test-${suffix}`
      const projectId = randomUUID()
      yield* withClient(async (client) => {
        await client.query(
          `insert into organization (id, name, slug, created_at)
             values ($1, 'Ticket index test', $2, now())`,
          [organizationId, orgSlug]
        )
        await client.query(
          `insert into project_index
               (id, slug, organization_id, key, name, icon, color, created_by, created_at)
             values ($1, $2, $3, 'T', 'Ticket index test', 'folder', 'blue', 'test-user', now())`,
          [projectId, projectSlug, organizationId]
        )
      })
      yield* Effect.addFinalizer(() =>
        withClient((client) =>
          client.query("delete from organization where id = $1", [
            organizationId
          ])
        )
      )

      const index = yield* TicketIndex.TicketIndex
      const project = yield* index.projectFor(orgSlug, projectSlug)
      const numbers = yield* Effect.forEach(
        Array.from({ length: 32 }),
        () => index.reserveTicketNumber(project),
        { concurrency: "unbounded" }
      )

      expect(numbers.toSorted((left, right) => left - right)).toEqual(
        Array.from({ length: 32 }, (_, value) => value + 1)
      )
    }).pipe(Effect.provide(TestLayer))
  )

  it.effect(
    "puts each ticket in the section of its sprint, and the rest in the catch-all",
    () =>
      Effect.gen(function* () {
        const organizationId = yield* seedRebuildProject
        const index = yield* TicketIndex.TicketIndex
        const writer = yield* TicketIndexWriter.TicketIndexWriter
        const project = yield* index.projectFor(organizationId, organizationId)
        const sprintOf = new Map([
          ["T-1", GroupId.make("G-1")],
          ["T-2", GroupId.make("G-2")],
          ["T-4", GroupId.make("G-9")]
        ])
        yield* Effect.forEach(
          ["T-1", "T-2", "T-3", "T-4"],
          (id) =>
            writer.upsertTicket(
              project,
              indexedDocument(id, {
                sprint: sprintOf.get(id)
              })
            ),
          { discard: true }
        )

        const sections = yield* index.querySections(
          project,
          { sort: { key: "id", dir: "asc" } },
          {
            viewerId: "viewer",
            limit: 10,
            sections: [
              sprintSection("G-1"),
              { key: "ungrouped" },
              sprintSection("G-2")
            ]
          }
        )

        expect(
          Object.fromEntries(
            [...sections].map(([key, section]) => [
              key,
              section.entries.map(({ entry }) => entry.id)
            ])
          )
        ).toEqual({ "G-1": ["T-1"], ungrouped: ["T-3", "T-4"], "G-2": ["T-2"] })
      }).pipe(Effect.provide(TestLayer))
  )

  it.effect("rebuilds an index row that is ahead of its ticket file", () =>
    Effect.gen(function* () {
      const organizationId = yield* seedRebuildProject
      const docs = Layer.succeed(TicketDocs.TicketDocs, {
        listIds: () => Effect.succeed([rebuiltDocument.id]),
        read: () => Effect.succeed(rebuiltDocument),
        create: () => unexpected("create"),
        restore: () => unexpected("restore"),
        update: () => unexpected("update"),
        remove: () => unexpected("remove"),
        discard: () => unexpected("discard"),
        scanRaw: () => Effect.succeed([]),
        readRaw: () => unexpected("readRaw")
      } satisfies TicketDocs.TicketDocs["Service"])
      yield* Effect.gen(function* () {
        const index = yield* TicketIndex.TicketIndex
        const writer = yield* TicketIndexWriter.TicketIndexWriter
        const maintenance = yield* TicketIndexMaintenance.TicketIndexMaintenance
        const project = yield* index.projectFor(organizationId, organizationId)
        yield* writer.upsertTicket(project, {
          ...rebuiltDocument,
          title: "Rolled back",
          updatedAt: DateTime.toDate(
            DateTime.makeUnsafe("2026-02-01T00:00:00.000Z")
          )
        })
        yield* maintenance.rebuildProject(project)
        const rows = yield* index.list(project, ["T-41"])
        expect(rows.map(({ id, title }) => [id, title])).toEqual([
          ["T-41", "Restored ticket"]
        ])
      }).pipe(
        Effect.provide(
          TicketIndexServices.layer.pipe(
            Layer.provide(docs),
            Layer.provide(DatabaseLive)
          )
        )
      )
    }).pipe(Effect.provide(DatabaseLive))
  )

  it.effect("clears cached git state when a rebuild changes the branch", () =>
    Effect.gen(function* () {
      const organizationId = yield* seedRebuildProject
      const onDisk: TicketDocs.TicketDocument = {
        ...rebuiltDocument,
        branch: "feat/new",
        updatedAt: DateTime.toDate(
          DateTime.makeUnsafe("2026-02-01T00:00:00.000Z")
        )
      }
      const docs = Layer.succeed(TicketDocs.TicketDocs, {
        listIds: () => Effect.succeed([onDisk.id]),
        read: () => Effect.succeed(onDisk),
        create: () => unexpected("create"),
        restore: () => unexpected("restore"),
        update: () => unexpected("update"),
        remove: () => unexpected("remove"),
        discard: () => unexpected("discard"),
        scanRaw: () => Effect.succeed([]),
        readRaw: () => unexpected("readRaw")
      } satisfies TicketDocs.TicketDocs["Service"])
      yield* Effect.gen(function* () {
        const index = yield* TicketIndex.TicketIndex
        const writer = yield* TicketIndexWriter.TicketIndexWriter
        const maintenance = yield* TicketIndexMaintenance.TicketIndexMaintenance
        const project = yield* index.projectFor(organizationId, organizationId)
        yield* writer.upsertTicket(project, {
          ...rebuiltDocument,
          branch: "feat/old"
        })
        yield* withClient((client) =>
          client.query(
            "update ticket_index set branch_deleted_at = now(), checks = 'failing', checks_head_sha = 'abc', checks_updated_at = now(), pr_updated_at = now() where project_id = $1",
            [project.projectId]
          )
        )
        yield* maintenance.rebuildProject(project)
        const row = yield* withClient((client) =>
          client.query(
            "select branch, branch_deleted_at, checks, checks_head_sha, checks_updated_at, pr_updated_at from ticket_index where project_id = $1",
            [project.projectId]
          )
        )
        expect(row.rows).toEqual([
          {
            branch: "feat/new",
            branch_deleted_at: null,
            checks: null,
            checks_head_sha: null,
            checks_updated_at: null,
            pr_updated_at: null
          }
        ])
      }).pipe(
        Effect.provide(
          TicketIndexServices.layer.pipe(
            Layer.provide(docs),
            Layer.provide(DatabaseLive)
          )
        )
      )
    }).pipe(Effect.provide(DatabaseLive))
  )

  it.effect("preserves edits and creations during a rebuild", () =>
    Effect.gen(function* () {
      const organizationId = yield* seedRebuildProject
      const collected = yield* Deferred.make<void>()
      const resume = yield* Deferred.make<void>()
      const docs = Layer.succeed(TicketDocs.TicketDocs, {
        listIds: () => Effect.succeed([rebuiltDocument.id]),
        read: () =>
          Effect.gen(function* () {
            yield* Deferred.succeed(collected, undefined)
            yield* Deferred.await(resume)
            return rebuiltDocument
          }),
        create: () => unexpected("create"),
        restore: () => unexpected("restore"),
        update: () => unexpected("update"),
        remove: () => unexpected("remove"),
        discard: () => unexpected("discard"),
        scanRaw: () => Effect.succeed([]),
        readRaw: () => unexpected("readRaw")
      } satisfies TicketDocs.TicketDocs["Service"])
      yield* Effect.gen(function* () {
        const index = yield* TicketIndex.TicketIndex
        const writer = yield* TicketIndexWriter.TicketIndexWriter
        const maintenance = yield* TicketIndexMaintenance.TicketIndexMaintenance
        const project = yield* index.projectFor(organizationId, organizationId)
        const fiber = yield* Effect.forkChild(
          maintenance.rebuildProject(project)
        )
        yield* Deferred.await(collected)
        const updatedAt = DateTime.toDate(
          DateTime.makeUnsafe("2026-02-01T00:00:00.000Z")
        )
        yield* writer.upsertTicket(project, {
          ...rebuiltDocument,
          title: "Newer",
          updatedAt
        })
        yield* writer.upsertTicket(
          project,
          indexedDocument("T-42", { title: "Created", updatedAt })
        )
        yield* Deferred.succeed(resume, undefined)
        yield* Fiber.join(fiber)
        const rows = yield* index.list(project, ["T-41", "T-42"])
        expect(
          rows
            .map(({ id, title }) => [id, title])
            .toSorted((a, b) => a[0].localeCompare(b[0]))
        ).toEqual([
          ["T-41", "Newer"],
          ["T-42", "Created"]
        ])
      }).pipe(
        Effect.provide(
          TicketIndexServices.layer.pipe(
            Layer.provide(docs),
            Layer.provide(DatabaseLive)
          )
        )
      )
    }).pipe(Effect.provide(DatabaseLive))
  )

  it.effect("advances the counter when rebuilding from ticket files", () =>
    Effect.gen(function* () {
      const suffix = randomUUID()
      const organizationId = `ticket-index-rebuild-${suffix}`
      const orgSlug = `ticket-index-rebuild-${suffix}`
      const projectSlug = `ticket-index-rebuild-${suffix}`
      const projectId = randomUUID()
      yield* withClient(async (client) => {
        await client.query(
          `insert into organization (id, name, slug, created_at)
             values ($1, 'Ticket index rebuild', $2, now())`,
          [organizationId, orgSlug]
        )
        await client.query(
          `insert into project_index
               (id, slug, organization_id, key, name, icon, color, created_by, created_at)
             values ($1, $2, $3, 'T', 'Ticket index rebuild', 'folder', 'blue', 'test-user', now())`,
          [projectId, projectSlug, organizationId]
        )
      })
      yield* Effect.addFinalizer(() =>
        withClient((client) =>
          client.query("delete from organization where id = $1", [
            organizationId
          ])
        )
      )

      const index = yield* TicketIndex.TicketIndex

      const maintenance = yield* TicketIndexMaintenance.TicketIndexMaintenance
      const project = yield* index.projectFor(orgSlug, projectSlug)
      yield* maintenance.rebuildProject(project)

      expect(yield* index.reserveTicketNumber(project)).toBe(42)
    }).pipe(Effect.provide(RebuildTestLayer))
  )

  it.effect("keeps stacked layers in step with the ticket", () =>
    Effect.gen(function* () {
      const suffix = randomUUID()
      const organizationId = `ticket-index-stack-${suffix}`
      const orgSlug = `ticket-index-stack-${suffix}`
      const projectSlug = `ticket-index-stack-${suffix}`
      const projectId = randomUUID()
      yield* withClient(async (client) => {
        await client.query(
          `insert into organization (id, name, slug, created_at)
               values ($1, 'Ticket index stack', $2, now())`,
          [organizationId, orgSlug]
        )
        await client.query(
          `insert into project_index
                 (id, slug, organization_id, key, name, icon, color, created_by, created_at)
               values ($1, $2, $3, 'T', 'Ticket index stack', 'folder', 'blue', 'test-user', now())`,
          [projectId, projectSlug, organizationId]
        )
      })
      yield* Effect.addFinalizer(() =>
        withClient((client) =>
          client.query("delete from organization where id = $1", [
            organizationId
          ])
        )
      )
      const layers = () =>
        withClient(async (client) => {
          const result = await client.query(
            `select branch, position, base, pr_state, landed
                 from ticket_branch where project_id = $1 and ticket_id = 'T-1' order by position`,
            [projectId]
          )
          return result.rows
        })

      const index = yield* TicketIndex.TicketIndex
      const writer = yield* TicketIndexWriter.TicketIndexWriter
      const branchIndex = yield* TicketBranchIndex.TicketBranchIndex
      const project = yield* index.projectFor(orgSlug, projectSlug)
      yield* writer.upsertTicket(
        project,
        indexedDocument("T-1", {
          branch: "api",
          prBase: "main",
          stack: [
            {
              branch: "ui",
              base: "api",
              pr: 2,
              prState: "open"
            },
            {
              branch: "polish",
              base: "ui",
              pr: 3,
              prState: "open"
            }
          ]
        })
      )
      yield* writer.upsertTicket(
        project,
        indexedDocument("T-1", {
          branch: "api",
          prBase: "main",
          stack: [
            {
              branch: "ui",
              base: "api",
              pr: 2,
              prState: "merged",
              landed: true
            },
            { branch: "docs" }
          ],
          ignoredBranches: ["spike"]
        })
      )

      expect(yield* layers()).toEqual([
        {
          branch: "ui",
          position: 0,
          base: "api",
          pr_state: "merged",
          landed: true
        },
        {
          branch: "docs",
          position: 1,
          base: null,
          pr_state: null,
          landed: false
        }
      ])
      expect((yield* index.list(project))[0]).toMatchObject({
        prBase: "main",
        ignoredBranches: ["spike"]
      })
      expect(
        yield* branchIndex.findStackLayers(projectId, defaultRepository, "ui")
      ).toEqual([{ ...project, ticketId: "T-1", branch: "ui" }])
      expect(
        yield* branchIndex.findStackLayers(projectId, defaultRepository, "api")
      ).toEqual([])
      expect(yield* branchIndex.stacksFor(project)).toEqual(
        new Map([
          [
            "T-1",
            [
              {
                branch: "ui",
                base: "api",
                pr: 2,
                prState: "merged",
                landed: true
              },
              { branch: "docs" }
            ]
          ]
        ])
      )
      expect(yield* branchIndex.stacksFor(project, [])).toEqual(new Map())

      const repoId = `repo-${suffix}`
      yield* withClient(async (client) => {
        const integrationId = randomUUID()
        const linkId = randomUUID()
        await client.query(
          `insert into organization_integration (id, organization_id, provider, status)
               values ($1, $2, 'github', 'active')`,
          [integrationId, organizationId]
        )
        await client.query(
          `insert into project_integration_link
                 (id, project_id, organization_id, organization_integration_id, provider, status)
               values ($1, $2, $3, $4, 'github', 'active')`,
          [linkId, projectId, organizationId, integrationId]
        )
        await client.query(
          `insert into project_github_repository
                 (project_integration_link_id, organization_id, status, repo_id, repo_owner, repo_name, default_branch)
               values ($1, $2, 'active', $3, 'acme', 'app', 'main')`,
          [linkId, organizationId, repoId]
        )
      })
      expect(
        yield* Effect.forEach(["api", "ui", "spike", "nope"], (branch) =>
          branchIndex.isRepositoryBranchAttached(repoId, branch)
        )
      ).toEqual([true, true, false, false])

      yield* writer.upsertTicket(
        project,
        indexedDocument("T-2", {
          branch: "feat/two",
          pr: 5,
          prState: "merged",
          prBase: "api",
          stack: [
            { branch: "two-ui", base: "feat/two", pr: 6, prState: "merged" },
            {
              branch: "two-docs",
              base: "feat/two",
              pr: 7,
              prState: "merged",
              landed: true
            }
          ]
        })
      )
      expect(
        yield* branchIndex.findMergesAwaiting(
          projectId,
          defaultRepository,
          "api"
        )
      ).toEqual([
        { ...project, ticketId: "T-2", branch: "feat/two", stacked: false }
      ])
      expect(
        yield* branchIndex.findMergesAwaiting(
          projectId,
          defaultRepository,
          "feat/two"
        )
      ).toEqual([
        { ...project, ticketId: "T-2", branch: "two-ui", stacked: true }
      ])
      expect(
        yield* branchIndex.findMergesAwaiting(
          projectId,
          defaultRepository,
          "main"
        )
      ).toEqual([])

      yield* writer.deleteTicket(project, "T-1")
      expect(yield* layers()).toEqual([])
    }).pipe(Effect.provide(TestLayer))
  )

  it.effect(
    "keeps a branch event for one repository away from another repository's ticket",
    () =>
      Effect.gen(function* () {
        const suffix = randomUUID()
        const organizationId = `ticket-index-repos-${suffix}`
        const projectId = randomUUID()
        yield* withClient(async (client) => {
          await client.query(
            "insert into organization (id, name, slug, created_at) values ($1, $1, $1, now())",
            [organizationId]
          )
          await client.query(
            "insert into project_index (id, slug, organization_id, key, name, icon, color, created_by, created_at) values ($1, $2, $2, 'T', 'Test', 'folder', 'blue', 'test-user', now())",
            [projectId, organizationId]
          )
        })
        yield* Effect.addFinalizer(() =>
          withClient((client) =>
            client.query("delete from organization where id = $1", [
              organizationId
            ])
          )
        )
        const index = yield* TicketIndex.TicketIndex
        const writer = yield* TicketIndexWriter.TicketIndexWriter
        const branchIndex = yield* TicketBranchIndex.TicketBranchIndex
        const project = yield* index.projectFor(organizationId, organizationId)
        const merged = {
          branch: "feat/login",
          prBase: "main",
          pr: 4,
          prState: "merged"
        } as const
        yield* Effect.forEach(
          [
            indexedDocument("T-1", { ...merged, repo: "repo-a" }),
            indexedDocument("T-2", { ...merged, repo: "repo-b" }),
            indexedDocument("T-3", {
              ...merged,
              stack: [{ branch: "feat/login-ui", base: "feat/login" }]
            })
          ],
          (document) => writer.upsertTicket(project, document)
        )
        const repoA = { repoId: "repo-a", isDefault: true }
        const repoB = { repoId: "repo-b", isDefault: false }

        expect(
          ticketIds(
            yield* branchIndex.findTicketsByBranch(
              projectId,
              repoB,
              "feat/login"
            )
          )
        ).toEqual(["T-2"])
        expect(
          ticketIds(
            yield* branchIndex.findTicketsByBranch(
              projectId,
              repoA,
              "feat/login"
            )
          )
        ).toEqual(["T-1", "T-3"])
        expect(
          yield* branchIndex.findStackLayers(projectId, repoB, "feat/login-ui")
        ).toEqual([])
        expect(
          ticketIds(
            yield* branchIndex.findStackLayers(
              projectId,
              repoA,
              "feat/login-ui"
            )
          )
        ).toEqual(["T-3"])
        expect(
          ticketIds(
            yield* branchIndex.findMergesAwaiting(projectId, repoB, "main")
          )
        ).toEqual(["T-2"])
        expect(
          yield* branchIndex.markBranchStale(
            projectId,
            repoB,
            "feat/login",
            DateTime.toDate(DateTime.makeUnsafe("2026-02-01T00:00:00.000Z"))
          )
        ).toEqual(["T-2"])
        expect(yield* branchIndex.getBranchDeletedAt(project, "T-1")).toBeNull()
        expect(
          (yield* index.list(project)).map((entry) => [entry.id, entry.repoId])
        ).toEqual(
          expect.arrayContaining([
            ["T-1", "repo-a"],
            ["T-2", "repo-b"],
            ["T-3", null]
          ])
        )
      }).pipe(Effect.provide(TestLayer))
  )

  it.effect("rebuilds stacked layers from ticket files", () =>
    Effect.gen(function* () {
      const suffix = randomUUID()
      const organizationId = `ticket-index-stack-rebuild-${suffix}`
      const projectId = randomUUID()
      yield* withClient(async (client) => {
        await client.query(
          `insert into organization (id, name, slug, created_at)
             values ($1, 'Ticket index stack rebuild', $1, now())`,
          [organizationId]
        )
        await client.query(
          `insert into project_index
               (id, slug, organization_id, key, name, icon, color, created_by, created_at)
             values ($1, $2, $2, 'T', 'Ticket index stack rebuild', 'folder', 'blue', 'test-user', now())`,
          [projectId, organizationId]
        )
      })
      yield* Effect.addFinalizer(() =>
        withClient((client) =>
          client.query("delete from organization where id = $1", [
            organizationId
          ])
        )
      )

      const index = yield* TicketIndex.TicketIndex

      const maintenance = yield* TicketIndexMaintenance.TicketIndexMaintenance
      const project = yield* index.projectFor(organizationId, organizationId)
      yield* maintenance.rebuildProject(project)
      yield* maintenance.rebuildProject(project)

      const rows = yield* withClient(async (client) => {
        const result = await client.query(
          "select ticket_id, branch, base from ticket_branch where project_id = $1",
          [projectId]
        )
        return result.rows
      })
      expect(rows).toEqual([{ ticket_id: "T-7", branch: "ui", base: "api" }])
    }).pipe(Effect.provide(StackRebuildTestLayer))
  )

  it.effect("rebuilds both relation directions from ticket files", () =>
    Effect.gen(function* () {
      const organizationId = `ticket-index-rel-rebuild-${randomUUID()}`
      yield* withClient(async (client) => {
        await client.query(
          "insert into organization (id, name, slug, created_at) values ($1, $1, $1, now())",
          [organizationId]
        )
        await client.query(
          "insert into project_index (id, slug, organization_id, key, name, icon, color, created_by, created_at) values ($1, $2, $2, 'T', 'Test', 'folder', 'blue', 'test-user', now())",
          [randomUUID(), organizationId]
        )
      })
      yield* Effect.addFinalizer(() =>
        withClient((client) =>
          client.query("delete from organization where id = $1", [
            organizationId
          ])
        )
      )
      const index = yield* TicketIndex.TicketIndex
      const maintenance = yield* TicketIndexMaintenance.TicketIndexMaintenance
      const project = yield* index.projectFor(organizationId, organizationId)
      yield* maintenance.rebuildProject(project)

      const relations = yield* index.relationsOfMany(project, ["T-1", "T-2"])
      expect(relations.get("T-2")?.blocking.map((ticket) => ticket.id)).toEqual(
        ["T-1"]
      )
      expect(
        relations.get("T-1")?.blockedBy.map((ticket) => ticket.id)
      ).toEqual(["T-2"])
    }).pipe(
      Effect.provide(
        TicketIndexServices.layer.pipe(
          Layer.provide(
            Layer.succeed(TicketDocs.TicketDocs, {
              listIds: () => Effect.succeed([ticketId("T-1"), ticketId("T-2")]),
              read: (_org, _slug, id) =>
                Effect.succeed(
                  id === "T-1"
                    ? indexedDocument("T-1", { blockedBy: [ticketId("T-2")] })
                    : indexedDocument(id)
                ),
              create: () => unexpected("TicketDocs.create"),
              restore: () => unexpected("TicketDocs.restore"),
              update: () => unexpected("TicketDocs.update"),
              remove: () => unexpected("TicketDocs.remove"),
              discard: () => unexpected("TicketDocs.discard"),
              scanRaw: () => Effect.succeed([]),
              readRaw: () => unexpected("TicketDocs.readRaw")
            } satisfies TicketDocs.TicketDocs["Service"])
          ),
          Layer.provide(DatabaseLive)
        )
      )
    )
  )

  it.effect("rebuilds a large project in bounded ticket batches", () => {
    const ids = Array.from({ length: 2001 }, (_, i) => ticketId(`T-${i + 1}`))
    return Effect.gen(function* () {
      const organizationId = yield* seedRebuildProject
      const index = yield* TicketIndex.TicketIndex
      const maintenance = yield* TicketIndexMaintenance.TicketIndexMaintenance
      const project = yield* index.projectFor(organizationId, organizationId)
      yield* withClient((client) =>
        client.query(`
          create function limit_rebuild_batch() returns trigger language plpgsql as $$
          begin
            if (select count(*) from inserted_tickets) > 2000 then
              raise exception 'ticket rebuild exceeded the batch limit';
            end if;
            return null;
          end $$;
          create trigger limit_rebuild_batch after insert on ticket_index
            referencing new table as inserted_tickets
            for each statement execute function limit_rebuild_batch();
        `)
      )
      yield* Effect.addFinalizer(() =>
        withClient((client) =>
          client.query("drop function limit_rebuild_batch() cascade")
        )
      )
      yield* maintenance.rebuildProject(project)

      const { rows } = yield* withClient((client) =>
        client.query<{ count: string; tags: Array<string> }>(
          `select count(*) as count,
                  (select tags from ticket_index
                     where project_id = $1 and ticket_id = 'T-2001') as tags
             from ticket_index where project_id = $1`,
          [project.projectId]
        )
      )
      expect(rows[0]).toEqual({ count: "2001", tags: ["perf", "load"] })
      const waiting = yield* index.relationsOf(project, "T-2001")
      expect(waiting.blockedBy.map((ticket) => ticket.id)).toEqual(["T-1"])
    }).pipe(
      Effect.provide(
        TicketIndexServices.layer.pipe(
          Layer.provide(
            Layer.succeed(TicketDocs.TicketDocs, {
              listIds: () => Effect.succeed(ids),
              read: (_org, _slug, id) =>
                Effect.succeed(
                  indexedDocument(id, {
                    tags: [tagName("perf"), tagName("load")],
                    blockedBy: id === "T-1" ? [] : [ticketId("T-1")]
                  })
                ),
              create: () => unexpected("TicketDocs.create"),
              restore: () => unexpected("TicketDocs.restore"),
              update: () => unexpected("TicketDocs.update"),
              remove: () => unexpected("TicketDocs.remove"),
              discard: () => unexpected("TicketDocs.discard"),
              scanRaw: () => Effect.succeed([]),
              readRaw: () => unexpected("TicketDocs.readRaw")
            } satisfies TicketDocs.TicketDocs["Service"])
          ),
          Layer.provide(DatabaseLive)
        )
      )
    )
  })

  it.effect("restores canonical comments as listable index rows", () => {
    const suffix = randomUUID()
    const organizationId = `ticket-index-comments-${suffix}`
    const orgSlug = `ticket-index-comments-${suffix}`
    const projectSlug = `ticket-index-comments-${suffix}`
    const projectId = randomUUID()
    const userId = `ticket-index-comments-user-${suffix}`
    const nativeId = commentId(`c_${randomUUID()}`)
    const linkedId = commentId(`c_${randomUUID()}`)
    const snapshotId = commentId(`c_${randomUUID()}`)
    const nativeCreatedAt = DateTime.toDate(
      DateTime.makeUnsafe("2021-04-01T01:02:03.456Z")
    )
    const linkedCreatedAt = DateTime.toDate(
      DateTime.makeUnsafe("2021-04-02T02:03:04.567Z")
    )
    const linkedEditedAt = DateTime.toDate(
      DateTime.makeUnsafe("2021-04-03T03:04:05.678Z")
    )
    const snapshotCreatedAt = DateTime.toDate(
      DateTime.makeUnsafe("2021-04-04T04:05:06.789Z")
    )
    const snapshotEditedAt = DateTime.toDate(
      DateTime.makeUnsafe("2021-04-05T05:06:07.890Z")
    )
    const largeBody = `Historical Jira body\n\n${"x".repeat(20_001)}`
    const rebuildDocument: TicketDocs.TicketDocument = {
      ...rebuiltDocument,
      id: ticketId("T-42"),
      createdBy: userId,
      commentsRegion: serializeCommentsRegion([
        {
          id: nativeId,
          author: { kind: "user", userId },
          origin: "native",
          createdAt: nativeCreatedAt,
          editedAt: null,
          body: "Native body"
        },
        {
          id: linkedId,
          author: { kind: "user", userId },
          origin: "jira",
          createdAt: linkedCreatedAt,
          editedAt: linkedEditedAt,
          body: largeBody
        },
        {
          id: snapshotId,
          author: {
            kind: "imported",
            displayName: "Former Jira User",
            source: "jira",
            sourceId: "jira-account-1"
          },
          origin: "jira",
          createdAt: snapshotCreatedAt,
          editedAt: snapshotEditedAt,
          body: "Snapshot body"
        }
      ])
    }
    const ticketDocs = Layer.succeed(TicketDocs.TicketDocs, {
      listIds: () => Effect.succeed([rebuildDocument.id]),
      read: () => Effect.succeed(rebuildDocument),
      create: () => unexpected("TicketDocs.create"),
      restore: () => unexpected("TicketDocs.restore"),
      update: () => unexpected("TicketDocs.update"),
      remove: () => unexpected("TicketDocs.remove"),
      discard: () => unexpected("TicketDocs.discard"),
      scanRaw: () => Effect.succeed([]),
      readRaw: () => unexpected("TicketDocs.readRaw")
    } satisfies TicketDocs.TicketDocs["Service"])
    const indexLayer = TicketIndexServices.layer.pipe(
      Layer.provide(ticketDocs),
      Layer.provide(DatabaseLive)
    )
    const author = {
      id: userIdSchema(userId),
      email: `${userId}@example.com`,
      name: "Linked User",
      username: "linked-user",
      image: null
    }
    const commentsLayer = Comments.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          ticketDocs,
          makeFakeAttachments(),
          Layer.mock(Projects.Projects, {}),
          Layer.mock(ProjectMembers.ProjectMembers, {}),
          Layer.mock(TicketIndex.TicketIndex, {}),
          Layer.mock(Users.Users, {
            findManyByIds: () => Effect.succeed([author])
          }),
          DatabaseLive,
          BunCrypto.layer
        )
      )
    )

    return Effect.gen(function* () {
      yield* withClient(async (client) => {
        await client.query(
          `insert into "user" (id, name, email, created_at, updated_at)
             values ($1, 'Linked User', $2, now(), now())`,
          [userId, `${userId}@example.com`]
        )
        await client.query(
          `insert into organization (id, name, slug, created_at)
             values ($1, 'Ticket index comments', $2, now())`,
          [organizationId, orgSlug]
        )
        await client.query(
          `insert into project_index
               (id, slug, organization_id, key, name, icon, color, created_by, created_at)
             values ($1, $2, $3, 'T', 'Ticket index comments', 'folder', 'blue', $4, now())`,
          [projectId, projectSlug, organizationId, userId]
        )
      })
      yield* Effect.addFinalizer(() =>
        withClient(async (client) => {
          await client.query(
            "delete from comment_index where project_id = $1",
            [projectId]
          )
          await client.query("delete from organization where id = $1", [
            organizationId
          ])
          await client.query('delete from "user" where id = $1', [userId])
        })
      )

      const index = yield* TicketIndex.TicketIndex

      const maintenance = yield* TicketIndexMaintenance.TicketIndexMaintenance
      const project = yield* index.projectFor(orgSlug, projectSlug)
      yield* maintenance.rebuildProject(project)

      const rows = yield* withClient((client) =>
        client.query<{
          id: string
          origin: string
          author_kind: string
          author_id: string | null
          imported_name: string | null
          imported_source: string | null
          imported_id: string | null
          created_at: Date
          edited_at: Date | null
        }>(
          `select id, origin, author_kind, author_id, imported_name,
                    imported_source, imported_id, created_at, edited_at
             from comment_index
             where project_id = $1 and ticket_id = $2
             order by created_at`,
          [projectId, rebuildDocument.id]
        )
      )
      expect(rows.rows).toEqual([
        {
          id: nativeId,
          origin: "native",
          author_kind: "user",
          author_id: userId,
          imported_name: null,
          imported_source: null,
          imported_id: null,
          created_at: nativeCreatedAt,
          edited_at: null
        },
        {
          id: linkedId,
          origin: "jira",
          author_kind: "user",
          author_id: userId,
          imported_name: null,
          imported_source: null,
          imported_id: null,
          created_at: linkedCreatedAt,
          edited_at: linkedEditedAt
        },
        {
          id: snapshotId,
          origin: "jira",
          author_kind: "imported",
          author_id: null,
          imported_name: "Former Jira User",
          imported_source: "jira",
          imported_id: "jira-account-1",
          created_at: snapshotCreatedAt,
          edited_at: snapshotEditedAt
        }
      ])

      const listed = yield* Effect.gen(function* () {
        const comments = yield* Comments.Comments
        return yield* comments.list(rebuildDocument.id)
      }).pipe(
        Effect.provide(commentsLayer),
        Effect.provideService(
          ProjectScope,
          projectScope("member", "developer", {
            userId,
            organizationId,
            orgSlug,
            slug: projectSlug,
            projectId
          })
        )
      )
      expect(listed).toEqual([
        {
          id: nativeId,
          ticketId: rebuildDocument.id,
          projectSlug,
          author: { kind: "user", user: author },
          origin: "native",
          body: "Native body",
          createdAt: nativeCreatedAt,
          editedAt: null,
          replyTo: null,
          resolution: null,
          tickets: []
        },
        {
          id: linkedId,
          ticketId: rebuildDocument.id,
          projectSlug,
          author: { kind: "user", user: author },
          origin: "jira",
          body: largeBody,
          createdAt: linkedCreatedAt,
          editedAt: linkedEditedAt,
          replyTo: null,
          resolution: null,
          tickets: []
        },
        {
          id: snapshotId,
          ticketId: rebuildDocument.id,
          projectSlug,
          author: {
            kind: "imported",
            displayName: "Former Jira User",
            source: "jira",
            sourceId: "jira-account-1"
          },
          origin: "jira",
          body: "Snapshot body",
          createdAt: snapshotCreatedAt,
          editedAt: snapshotEditedAt,
          replyTo: null,
          resolution: null,
          tickets: []
        }
      ])
    }).pipe(Effect.provide(indexLayer))
  })

  it.effect(
    "rebuilds a project whose tickets keep comments by deleted users",
    () => {
      const suffix = randomUUID()
      const organizationId = `ticket-index-deleted-author-${suffix}`
      const orgSlug = organizationId
      const projectSlug = organizationId
      const projectId = randomUUID()
      const userId = `ticket-index-author-${suffix}`
      const keptId = commentId(`c_${randomUUID()}`)
      const createdAt = DateTime.toDate(
        DateTime.makeUnsafe("2021-04-01T01:02:03.456Z")
      )
      const document: TicketDocs.TicketDocument = {
        ...rebuiltDocument,
        id: ticketId("T-43"),
        createdBy: userId,
        commentsRegion: serializeCommentsRegion([
          {
            id: keptId,
            author: { kind: "user", userId },
            origin: "native",
            createdAt,
            editedAt: null,
            body: "Still here"
          },
          {
            id: commentId(`c_${randomUUID()}`),
            author: { kind: "user", userId: `deleted-user-${suffix}` },
            origin: "native",
            createdAt,
            editedAt: null,
            body: "Author was deleted"
          }
        ])
      }
      const indexLayer = TicketIndexServices.layer.pipe(
        Layer.provide(
          Layer.succeed(TicketDocs.TicketDocs, {
            listIds: () => Effect.succeed([document.id]),
            read: () => Effect.succeed(document),
            create: () => unexpected("TicketDocs.create"),
            restore: () => unexpected("TicketDocs.restore"),
            update: () => unexpected("TicketDocs.update"),
            remove: () => unexpected("TicketDocs.remove"),
            discard: () => unexpected("TicketDocs.discard"),
            scanRaw: () => Effect.succeed([]),
            readRaw: () => unexpected("TicketDocs.readRaw")
          } satisfies TicketDocs.TicketDocs["Service"])
        ),
        Layer.provide(DatabaseLive)
      )

      return Effect.gen(function* () {
        yield* withClient(async (client) => {
          await client.query(
            `insert into "user" (id, name, email, created_at, updated_at)
             values ($1, 'Author', $2, now(), now())`,
            [userId, `${userId}@example.com`]
          )
          await client.query(
            `insert into organization (id, name, slug, created_at)
             values ($1, 'Deleted author', $2, now())`,
            [organizationId, orgSlug]
          )
          await client.query(
            `insert into project_index
               (id, slug, organization_id, key, name, icon, color, created_by, created_at)
             values ($1, $2, $3, 'T', 'Deleted author', 'folder', 'blue', $4, now())`,
            [projectId, projectSlug, organizationId, userId]
          )
        })
        yield* Effect.addFinalizer(() =>
          withClient(async (client) => {
            await client.query("delete from organization where id = $1", [
              organizationId
            ])
            await client.query('delete from "user" where id = $1', [userId])
          })
        )

        const index = yield* TicketIndex.TicketIndex

        const maintenance = yield* TicketIndexMaintenance.TicketIndexMaintenance
        const project = yield* index.projectFor(orgSlug, projectSlug)
        const summary = yield* maintenance.rebuildProject(project)
        expect(summary.indexed).toBe(1)

        const rows = yield* withClient((client) =>
          client.query<Readonly<{ id: string }>>(
            "select id from comment_index where project_id = $1",
            [projectId]
          )
        )
        expect(rows.rows).toEqual([{ id: keptId }])
      }).pipe(Effect.provide(indexLayer))
    }
  )

  it.effect("queries, filters, paginates, and counts indexed tickets", () =>
    Effect.gen(function* () {
      const suffix = randomUUID()
      const organizationId = `ticket-index-query-${suffix}`
      const orgSlug = `ticket-index-query-${suffix}`
      const projectSlug = `ticket-index-query-${suffix}`
      const projectId = randomUUID()
      yield* withClient(async (client) => {
        await client.query(
          `insert into organization (id, name, slug, created_at)
             values ($1, 'Ticket index query', $2, now())`,
          [organizationId, orgSlug]
        )
        await client.query(
          `insert into project_index
               (id, slug, organization_id, key, name, icon, color, created_by, created_at)
             values ($1, $2, $3, 'T', 'Ticket index query', 'folder', 'blue', 'test-user', now())`,
          [projectId, projectSlug, organizationId]
        )
      })
      yield* Effect.addFinalizer(() =>
        withClient((client) =>
          client.query("delete from organization where id = $1", [
            organizationId
          ])
        )
      )

      const index = yield* TicketIndex.TicketIndex
      const writer = yield* TicketIndexWriter.TicketIndexWriter
      const branchIndex = yield* TicketBranchIndex.TicketBranchIndex
      const project = yield* index.projectFor(orgSlug, projectSlug)
      const januaryTenth = DateTime.toDate(
        DateTime.makeUnsafe("2026-01-10T00:00:00.000Z")
      )
      const januaryEleventh = DateTime.toDate(
        DateTime.makeUnsafe("2026-01-11T00:00:00.000Z")
      )
      const januaryTwelfth = DateTime.toDate(
        DateTime.makeUnsafe("2026-01-12T00:00:00.000Z")
      )
      const documents = [
        indexedDocument("T-2", {
          status: ticketStatus("todo"),
          priority: "low",
          tags: [tagName("backend")],
          assignees: ["viewer"],
          branch: "feat/T-2",
          updatedAt: januaryTenth
        }),
        indexedDocument("T-10", {
          title: "Alpha %_ literal",
          status: ticketStatus("in_progress"),
          type: TypeKey.make("feat"),
          priority: "high",
          updatedAt: januaryEleventh
        }),
        indexedDocument("T-11", {
          title: "Beta",
          status: ticketStatus("in_progress"),
          type: TypeKey.make("bug"),
          priority: "med",
          tags: [tagName("backend")],
          assignees: ["viewer"],
          branch: "feat/T-11",
          pr: 11,
          updatedAt: januaryTwelfth
        }),
        indexedDocument("T-12", {
          archivedAt: januaryTwelfth,
          updatedAt: januaryTwelfth
        }),
        indexedDocument("T-13", {
          title: "İstanbul",
          updatedAt: januaryTwelfth
        }),
        indexedDocument("T-14", {
          title: "istanbul",
          updatedAt: januaryTwelfth
        })
      ]
      yield* Effect.forEach(documents, (document) =>
        writer.upsertTicket(project, document)
      )

      yield* branchIndex.markBranchStale(
        projectId,
        defaultRepository,
        "feat/T-2",
        januaryTwelfth
      )
      expect(yield* branchIndex.getBranchDeletedAt(project, "T-2")).toEqual(
        januaryTwelfth
      )
      expect(yield* branchIndex.getBranchDeletedAt(project, "T-10")).toBeNull()
      expect(
        yield* branchIndex.getBranchDeletedAt(
          { ...project, orgSlug: "wrong-org" },
          "T-2"
        )
      ).toBeNull()
      expect(
        yield* branchIndex.getBranchDeletedAt(
          { ...project, slug: "wrong-project" },
          "T-2"
        )
      ).toBeNull()
      expect(
        yield* branchIndex.getBranchDeletedAt(project, "T-missing")
      ).toBeNull()

      const firstPage = yield* index.query(
        project,
        { sort: { key: "id", dir: "asc" } },
        { viewerId: "viewer", limit: 2 }
      )
      expect(firstPage.map(({ entry }) => entry.id)).toEqual(["T-2", "T-10"])

      const secondPage = yield* index.query(
        project,
        {
          sort: { key: "id", dir: "asc" },
          cursor: encodeCursor({
            id: "T-10",
            sort: padNumericIdSort("T-10")!
          })
        },
        { viewerId: "viewer", limit: 2 }
      )
      expect(secondPage.map(({ entry }) => entry.id)).toEqual(["T-11", "T-13"])

      const included = yield* index.query(
        project,
        { sort: { key: "id", dir: "asc" } },
        {
          viewerId: "viewer",
          ticketIds: ["T-11", "T-2"],
          limit: 10
        }
      )
      expect(included.map(({ entry }) => entry.id)).toEqual(["T-2", "T-11"])

      const excluded = yield* index.query(
        project,
        { sort: { key: "id", dir: "asc" } },
        {
          viewerId: "viewer",
          excludeTicketIds: ["T-2", "T-10", "T-11", "T-13"],
          limit: 10
        }
      )
      expect(excluded.map(({ entry }) => entry.id)).toEqual(["T-14"])

      const filtered = yield* index.query(
        project,
        {
          sort: { key: "updated", dir: "desc" },
          status: [ticketStatus("in_progress")],
          assignee: ["mine"],
          tags: [tagName("backend")],
          hasBranch: true,
          hasPr: true,
          updatedAfter: januaryEleventh
        },
        { viewerId: "viewer", limit: 10 }
      )
      expect(filtered.map(({ entry }) => entry.id)).toEqual(["T-11"])

      const filterCases: ReadonlyArray<{
        filter: TicketFilter
        expected: ReadonlyArray<string>
      }> = [
        {
          filter: { status: [ticketStatus("in_progress")] },
          expected: ["T-10", "T-11"]
        },
        { filter: { type: [TypeKey.make("bug")] }, expected: ["T-11"] },
        {
          filter: { assignee: ["unassigned"] },
          expected: ["T-10", "T-13", "T-14"]
        },
        {
          filter: { assignee: ["mine"] },
          expected: ["T-2", "T-11"]
        },
        { filter: { tags: [tagName("backend")] }, expected: ["T-2", "T-11"] },
        {
          filter: { hasBranch: false },
          expected: ["T-10", "T-13", "T-14"]
        },
        {
          filter: { hasPr: false },
          expected: ["T-2", "T-10", "T-13", "T-14"]
        },
        {
          filter: { updatedAfter: januaryEleventh },
          expected: ["T-11", "T-13", "T-14"]
        },
        { filter: { status: [] }, expected: [] },
        { filter: { tags: [] }, expected: [] }
      ]
      yield* Effect.forEach(filterCases, ({ filter, expected }) =>
        Effect.gen(function* () {
          const rows = yield* index.query(
            project,
            { ...filter, sort: { key: "id", dir: "asc" } },
            { viewerId: "viewer", limit: 10 }
          )
          expect(rows.map(({ entry }) => entry.id)).toEqual(expected)
        })
      )

      const literalSearch = yield* index.query(
        project,
        { q: "%_", sort: { key: "created", dir: "desc" } },
        { viewerId: "viewer", limit: 10 }
      )
      expect(literalSearch.map(({ entry }) => entry.id)).toEqual(["T-10"])

      const unicodeSearch = yield* index.query(
        project,
        { q: "İstanbul", sort: { key: "created", dir: "desc" } },
        { viewerId: "viewer", limit: 10 }
      )
      expect(unicodeSearch.map(({ entry }) => entry.id)).toEqual([
        "T-14",
        "T-13"
      ])

      const firstTitlePage = yield* index.query(
        project,
        { sort: { key: "title", dir: "asc" } },
        { viewerId: "viewer", limit: 3 }
      )
      expect(firstTitlePage.map(({ entry }) => entry.id)).toEqual([
        "T-10",
        "T-11",
        "T-13"
      ])

      const lastTitle = firstTitlePage.at(-1)!
      const secondTitlePage = yield* index.query(
        project,
        {
          sort: { key: "title", dir: "asc" },
          cursor: encodeCursor({
            id: lastTitle.entry.id,
            sort: lastTitle.sortValue
          })
        },
        { viewerId: "viewer", limit: 3 }
      )
      expect(secondTitlePage.map(({ entry }) => entry.id)).toEqual([
        "T-14",
        "T-2"
      ])

      const counts = yield* index.count(
        project,
        { tags: [tagName("backend")] },
        { viewerId: "viewer" }
      )
      expect(counts).toEqual({
        total: 2,
        byStatus: { todo: 1, in_progress: 1 }
      })

      const titleSort = { key: "title", dir: "asc" } as const
      const byStatus = yield* index.querySections(
        project,
        { sort: titleSort, status: [ticketStatus("todo")] },
        { viewerId: "viewer", limit: 2, sections: "status" }
      )
      // Each status is limited on its own; counts ignore the status filter.
      expect(summarize(byStatus)).toEqual({
        todo: { total: 3, byStatus: { todo: 3 }, ids: ["T-13", "T-14"] },
        in_progress: { total: 2, byStatus: { in_progress: 2 }, ids: [] }
      })
      // Same entries as a plain query, so "load more" can continue from them.
      expect(byStatus.get("todo")?.entries).toEqual(
        yield* index.query(
          project,
          {
            sort: titleSort,
            status: [ticketStatus("todo")],
            section: { status: [ticketStatus("todo")] }
          },
          { viewerId: "viewer", limit: 2 }
        )
      )

      const bySprint = yield* index.querySections(
        project,
        { sort: { key: "id", dir: "asc" } },
        {
          viewerId: "viewer",
          limit: 10,
          sections: [
            {
              key: "G-1",
              members: {
                sprints: [],
                tickets: ["T-11", "T-2", "T-12"],
                outsideSprints: null
              }
            },
            { key: "ungrouped" }
          ]
        }
      )
      expect(summarize(bySprint)).toEqual({
        "G-1": {
          total: 2,
          byStatus: { todo: 1, in_progress: 1 },
          ids: ["T-2", "T-11"]
        },
        ungrouped: {
          total: 3,
          byStatus: { todo: 2, in_progress: 1 },
          ids: ["T-10", "T-13", "T-14"]
        }
      })

      const selectedOnly = yield* index.querySections(
        project,
        { sort: { key: "id", dir: "asc" } },
        {
          viewerId: "viewer",
          limit: 10,
          sections: [
            {
              key: "G-1",
              members: {
                sprints: [],
                tickets: ["T-11", "T-2", "T-12"],
                outsideSprints: null
              }
            }
          ]
        }
      )
      expect(summarize(selectedOnly)).toEqual({
        "G-1": {
          total: 2,
          byStatus: { todo: 1, in_progress: 1 },
          ids: ["T-2", "T-11"]
        }
      })

      const archived = yield* index.query(
        project,
        {
          archived: true,
          sort: { key: "id", dir: "asc" }
        },
        { viewerId: "viewer", limit: 10 }
      )
      expect(archived.map(({ entry }) => entry.id)).toEqual(["T-12"])
    }).pipe(Effect.provide(TestLayer))
  )

  it.effect("groups tickets by epic in one pass", () =>
    Effect.gen(function* () {
      const suffix = randomUUID()
      const organizationId = `ticket-index-parent-${suffix}`
      const orgSlug = `ticket-index-parent-${suffix}`
      const projectSlug = `ticket-index-parent-${suffix}`
      const projectId = randomUUID()
      yield* withClient(async (client) => {
        await client.query(
          `insert into organization (id, name, slug, created_at)
             values ($1, 'Ticket index parent', $2, now())`,
          [organizationId, orgSlug]
        )
        await client.query(
          `insert into project_index
               (id, slug, organization_id, key, name, icon, color, created_by, created_at)
             values ($1, $2, $3, 'T', 'Ticket index parent', 'folder', 'blue', 'test-user', now())`,
          [projectId, projectSlug, organizationId]
        )
      })
      yield* Effect.addFinalizer(() =>
        withClient((client) =>
          client.query("delete from organization where id = $1", [
            organizationId
          ])
        )
      )

      const index = yield* TicketIndex.TicketIndex
      const writer = yield* TicketIndexWriter.TicketIndexWriter
      const project = yield* index.projectFor(orgSlug, projectSlug)
      const epic = ticketId("T-1")
      yield* Effect.forEach(
        [
          indexedDocument("T-1", { type: TypeKey.make("epic") }),
          indexedDocument("T-2", { parent: epic }),
          indexedDocument("T-3", {
            parent: epic,
            status: ticketStatus("in_progress")
          }),
          indexedDocument("T-4", { parent: epic }),
          indexedDocument("T-5", {})
        ],
        (document) => writer.upsertTicket(project, document)
      )

      const grouped = yield* index.querySections(
        project,
        {
          type: [
            TypeKey.make("feat"),
            TypeKey.make("bug"),
            TypeKey.make("chore"),
            "none"
          ],
          parent: [epic, "none"],
          sort: { key: "id", dir: "asc" }
        },
        { viewerId: "viewer", limit: 2, sections: "parent" }
      )

      const idsUnder = (key: string) =>
        grouped.get(key)?.entries.map(({ entry }) => entry.id)
      expect(grouped.get(epic)?.counts).toEqual({
        total: 3,
        byStatus: { in_progress: 1, todo: 2 }
      })
      expect(grouped.get("none")?.counts).toEqual({
        total: 1,
        byStatus: { todo: 1 }
      })
      expect(idsUnder(epic)).toEqual(["T-2", "T-3"])
      expect(idsUnder("none")).toEqual(["T-5"])
    }).pipe(Effect.provide(TestLayer))
  )

  it.effect("sections sub-tickets under their parent ticket", () =>
    Effect.gen(function* () {
      const organizationId = yield* seedRebuildProject
      const index = yield* TicketIndex.TicketIndex
      const writer = yield* TicketIndexWriter.TicketIndexWriter
      const project = yield* index.projectFor(organizationId, organizationId)
      const epic = ticketId("T-1")
      const parent = ticketId("T-2")
      yield* Effect.forEach(
        [
          indexedDocument("T-1", { type: TypeKey.make("epic") }),
          indexedDocument("T-2", { parent: epic }),
          indexedDocument("T-3", { parent }),
          indexedDocument("T-4", {})
        ],
        (document) => writer.upsertTicket(project, document)
      )

      const query = {
        type: [
          TypeKey.make("feat"),
          TypeKey.make("bug"),
          TypeKey.make("chore"),
          "none"
        ],
        sort: { key: "id", dir: "asc" }
      } as const
      const options = { viewerId: "viewer", limit: 10 }
      const grouped = yield* index.querySections(project, query, {
        ...options,
        sections: "ticketParent"
      })
      const page = (key: ParentFilter) =>
        index
          .query(
            project,
            { ...query, section: { ticketParent: [key] } },
            options
          )
          .pipe(Effect.map((rows) => rows.map(({ entry }) => entry.id)))

      expect(grouped.get(parent)?.entries.map(({ entry }) => entry.id)).toEqual(
        ["T-3"]
      )
      expect(grouped.get("none")?.entries.map(({ entry }) => entry.id)).toEqual(
        ["T-2", "T-4"]
      )
      expect(yield* page(parent)).toEqual(["T-3"])
      expect(yield* page("none")).toEqual(["T-2", "T-4"])
    }).pipe(Effect.provide(TestLayer))
  )

  it.effect("returns each row's parent with its title and type", () =>
    Effect.gen(function* () {
      const organizationId = yield* seedRebuildProject
      const index = yield* TicketIndex.TicketIndex
      const writer = yield* TicketIndexWriter.TicketIndexWriter
      const project = yield* index.projectFor(organizationId, organizationId)
      yield* Effect.forEach(
        [
          indexedDocument("T-1", {
            type: TypeKey.make("epic"),
            title: "Launch"
          }),
          indexedDocument("T-2", { parent: ticketId("T-1"), title: "Billing" }),
          indexedDocument("T-3", { parent: ticketId("T-2") })
        ],
        (document) => writer.upsertTicket(project, document)
      )

      const rows = yield* index.query(
        project,
        { sort: { key: "id", dir: "asc" } },
        { viewerId: "viewer", limit: 10 }
      )

      expect(rows.map(({ entry }) => entry.parent)).toEqual([
        null,
        { id: "T-1", title: "Launch", type: TypeKey.make("epic") },
        { id: "T-2", title: "Billing", type: null }
      ])
    }).pipe(Effect.provide(TestLayer))
  )

  it.effect("reads and filters legacy indexed types as no type", () =>
    Effect.gen(function* () {
      const organizationId = yield* seedRebuildProject
      const index = yield* TicketIndex.TicketIndex
      const writer = yield* TicketIndexWriter.TicketIndexWriter
      const project = yield* index.projectFor(organizationId, organizationId)
      yield* writer.upsertTicket(project, indexedDocument("T-1"))
      yield* writer.upsertTicket(
        project,
        indexedDocument("T-2", {
          parent: ticketId("T-1"),
          type: TypeKey.make("bug")
        })
      )
      yield* withClient((client) =>
        client.query(
          "update ticket_index set type = 'other' where project_id = $1 and ticket_id = 'T-1'",
          [project.projectId]
        )
      )

      const entries = yield* index.list(project, ["T-1", "T-2"])
      expect(entries.find((entry) => entry.id === "T-1")?.type).toBeNull()
      expect(
        entries.find((entry) => entry.id === "T-2")?.parent?.type
      ).toBeNull()
      const options = { viewerId: "viewer", limit: 10 }
      const sort = { key: "id", dir: "asc" } satisfies TicketSort
      const included = yield* index.query(
        project,
        { type: ["none"], sort },
        options
      )
      const excluded = yield* index.query(
        project,
        { excludeType: ["none"], sort },
        options
      )
      expect(included.map(({ entry }) => entry.id)).toEqual(["T-1"])
      expect(excluded.map(({ entry }) => entry.id)).toEqual(["T-2"])
    }).pipe(Effect.provide(TestLayer))
  )

  it.effect(
    "stores custom type keys and no type, and lists, filters and counts by both",
    () =>
      Effect.gen(function* () {
        const organizationId = yield* seedRebuildProject
        const index = yield* TicketIndex.TicketIndex
        const writer = yield* TicketIndexWriter.TicketIndexWriter
        const project = yield* index.projectFor(organizationId, organizationId)
        const incident = TypeKey.make("incident-lite")
        yield* Effect.forEach(
          [
            indexedDocument("T-1", { type: TypeKey.make("epic") }),
            indexedDocument("T-2", { type: incident, title: "Outage" }),
            indexedDocument("T-3", { type: null }),
            indexedDocument("T-4", {
              type: TypeKey.make("bug"),
              parent: ticketId("T-2")
            }),
            indexedDocument("T-5", {
              type: incident,
              status: ticketStatus("in_progress")
            })
          ],
          (document) => writer.upsertTicket(project, document)
        )
        const options = { viewerId: "viewer", limit: 10 }
        const sort = { key: "id", dir: "asc" } as const
        const idsFor = (type: TicketFilter["type"]) =>
          index
            .query(project, { type, sort }, options)
            .pipe(Effect.map((rows) => rows.map(({ entry }) => entry.id)))

        const all = yield* index.list(project)
        expect(
          Object.fromEntries(all.map((entry) => [entry.id, entry.type]))
        ).toEqual({
          "T-1": "epic",
          "T-2": "incident-lite",
          "T-3": null,
          "T-4": "bug",
          "T-5": "incident-lite"
        })
        expect(all.find((entry) => entry.id === "T-4")?.parent).toEqual({
          id: "T-2",
          title: "Outage",
          type: "incident-lite"
        })
        expect(yield* idsFor([incident])).toEqual(["T-2", "T-5"])
        expect(yield* idsFor(["none"])).toEqual(["T-3"])
        expect(yield* idsFor(["none", incident])).toEqual(["T-2", "T-3", "T-5"])
        expect(yield* idsFor([])).toEqual([])
        expect(
          yield* index.count(project, { type: [incident] }, options)
        ).toEqual({ total: 2, byStatus: { in_progress: 1, todo: 1 } })
        expect(
          yield* index.count(project, { type: ["none"] }, options)
        ).toEqual({ total: 1, byStatus: { todo: 1 } })

        const idsWithout = (
          excludeType: TicketFilter["type"],
          type?: TicketFilter["type"]
        ) =>
          index
            .query(project, { type, excludeType, sort }, options)
            .pipe(Effect.map((rows) => rows.map(({ entry }) => entry.id)))
        expect(yield* idsWithout([EPIC_TYPE])).toEqual([
          "T-2",
          "T-3",
          "T-4",
          "T-5"
        ])
        expect(yield* idsWithout(["none", incident])).toEqual(["T-1", "T-4"])
        expect(yield* idsWithout([])).toHaveLength(5)
        expect(
          yield* idsWithout([incident], [incident, "none", EPIC_TYPE])
        ).toEqual(["T-1", "T-3"])
        expect(
          yield* index.count(project, { excludeType: [EPIC_TYPE] }, options)
        ).toEqual({ total: 4, byStatus: { in_progress: 1, todo: 3 } })

        const sections = yield* index.querySections(
          project,
          { excludeType: [EPIC_TYPE], sort },
          { ...options, sections: "ticketParent" }
        )
        expect(
          sections.get("none")?.entries.map(({ entry }) => entry.id)
        ).toEqual(["T-2", "T-3", "T-5"])
        expect(
          sections.get("T-2")?.entries.map(({ entry }) => entry.id)
        ).toEqual(["T-4"])
      }).pipe(Effect.provide(TestLayer))
  )

  it.effect("sections a lone sub-ticket under its parent's epic", () =>
    Effect.gen(function* () {
      const organizationId = yield* seedRebuildProject
      const index = yield* TicketIndex.TicketIndex
      const writer = yield* TicketIndexWriter.TicketIndexWriter
      const project = yield* index.projectFor(organizationId, organizationId)
      const epic = ticketId("T-1")
      yield* Effect.forEach(
        [
          indexedDocument("T-1", { type: TypeKey.make("epic") }),
          indexedDocument("T-2", { parent: epic }),
          indexedDocument("T-3", {
            parent: ticketId("T-2"),
            assignees: ["viewer"]
          }),
          indexedDocument("T-4", { assignees: ["viewer"] })
        ],
        (document) => writer.upsertTicket(project, document)
      )

      const mine = {
        type: [
          TypeKey.make("feat"),
          TypeKey.make("bug"),
          TypeKey.make("chore"),
          "none"
        ],
        assignee: ["mine"],
        subTickets: "nested",
        sort: { key: "id", dir: "asc" }
      } as const
      const options = { viewerId: "viewer", limit: 10 }
      const grouped = yield* index.querySections(project, mine, {
        ...options,
        sections: "parent"
      })
      const page = (key: ParentFilter) =>
        index
          .query(project, { ...mine, section: { parent: [key] } }, options)
          .pipe(Effect.map((rows) => rows.map(({ entry }) => entry.id)))

      expect(grouped.get(epic)?.entries.map(({ entry }) => entry.id)).toEqual([
        "T-3"
      ])
      expect(grouped.get("none")?.entries.map(({ entry }) => entry.id)).toEqual(
        ["T-4"]
      )
      expect(yield* page(epic)).toEqual(["T-3"])
      expect(yield* page("none")).toEqual(["T-4"])
    }).pipe(Effect.provide(TestLayer))
  )

  it.effect("counts sub-tickets and nests them under a matching parent", () =>
    Effect.gen(function* () {
      const suffix = randomUUID()
      const organizationId = `ticket-index-sub-${suffix}`
      const orgSlug = `ticket-index-sub-${suffix}`
      const projectSlug = `ticket-index-sub-${suffix}`
      const projectId = randomUUID()
      yield* withClient(async (client) => {
        await client.query(
          `insert into organization (id, name, slug, created_at)
             values ($1, 'Ticket index sub-tickets', $2, now())`,
          [organizationId, orgSlug]
        )
        await client.query(
          `insert into project_index
               (id, slug, organization_id, key, name, icon, color, created_by, created_at)
             values ($1, $2, $3, 'T', 'Ticket index sub-tickets', 'folder', 'blue', 'test-user', now())`,
          [projectId, projectSlug, organizationId]
        )
      })
      yield* Effect.addFinalizer(() =>
        withClient((client) =>
          client.query("delete from organization where id = $1", [
            organizationId
          ])
        )
      )

      const index = yield* TicketIndex.TicketIndex
      const writer = yield* TicketIndexWriter.TicketIndexWriter
      const project = yield* index.projectFor(orgSlug, projectSlug)
      const epic = ticketId("T-1")
      const parent = ticketId("T-2")
      yield* Effect.forEach(
        [
          indexedDocument("T-1", { type: TypeKey.make("epic") }),
          indexedDocument("T-2", { parent: epic }),
          indexedDocument("T-3", { parent }),
          indexedDocument("T-4", {
            parent,
            archivedAt: DateTime.toDate(DateTime.nowUnsafe())
          }),
          indexedDocument("T-5", { parent, status: ticketStatus("done") })
        ],
        (document) => writer.upsertTicket(project, document)
      )

      const ids = (status: string) =>
        index
          .query(
            project,
            {
              status: [ticketStatus(status)],
              subTickets: "nested",
              sort: { key: "id", dir: "asc" }
            },
            { viewerId: "viewer", limit: 10 }
          )
          .pipe(Effect.map((rows) => rows.map(({ entry }) => entry.id)))
      const counts = new Map(
        (yield* index.list(project)).map((entry) => [
          entry.id,
          [entry.subTicketDoneCount, entry.subTicketCount]
        ])
      )

      expect(counts.get(epic)).toEqual([0, 1])
      expect(counts.get(parent)).toEqual([1, 2])
      expect(yield* ids("todo")).toEqual(["T-1", "T-2"])
      expect(yield* ids("done")).toEqual(["T-5"])

      const doneSection = (subTickets: "nested" | "flat") =>
        index
          .query(
            project,
            {
              subTickets,
              section: { status: [ticketStatus("done")] },
              sort: { key: "id", dir: "asc" }
            },
            { viewerId: "viewer", limit: 10 }
          )
          .pipe(Effect.map((rows) => rows.map(({ entry }) => entry.id)))
      expect(yield* doneSection("nested")).toEqual(["T-5"])
      expect(yield* doneSection("flat")).toEqual(["T-5"])

      const todoSection = yield* index
        .query(
          project,
          {
            subTickets: "nested",
            section: { status: [ticketStatus("todo")] },
            sort: { key: "id", dir: "asc" }
          },
          { viewerId: "viewer", limit: 10 }
        )
        .pipe(Effect.map((rows) => rows.map(({ entry }) => entry.id)))
      expect(todoSection).toEqual(["T-1", "T-2"])

      const byStatus = yield* index.querySections(
        project,
        { subTickets: "nested", sort: { key: "id", dir: "asc" } },
        { viewerId: "viewer", limit: 10, sections: "status" }
      )
      expect(
        byStatus.get("todo")?.entries.map(({ entry }) => entry.id)
      ).toEqual(["T-1", "T-2"])
      expect(
        byStatus.get("done")?.entries.map(({ entry }) => entry.id)
      ).toEqual(["T-5"])
      expect(
        byStatus
          .get("todo")
          ?.entries.map(({ entry }) => [entry.id, entry.subTicketsInSection])
      ).toEqual([
        ["T-1", 1],
        ["T-2", 1]
      ])
    }).pipe(Effect.provide(TestLayer))
  )

  it.effect(
    "derives blocked state and both relation directions from frontmatter links",
    () =>
      Effect.gen(function* () {
        const suffix = randomUUID()
        const organizationId = `ticket-index-rel-${suffix}`
        const projectId = randomUUID()
        yield* withClient(async (client) => {
          await client.query(
            `insert into organization (id, name, slug, created_at)
               values ($1, 'Ticket relations', $1, now())`,
            [organizationId]
          )
          await client.query(
            `insert into project_index
                 (id, slug, organization_id, key, name, icon, color, created_by, created_at)
               values ($1, $2, $2, 'T', 'Ticket relations', 'folder', 'blue', 'test-user', now())`,
            [projectId, organizationId]
          )
        })
        yield* Effect.addFinalizer(() =>
          withClient((client) =>
            client.query("delete from organization where id = $1", [
              organizationId
            ])
          )
        )

        const index = yield* TicketIndex.TicketIndex
        const writer = yield* TicketIndexWriter.TicketIndexWriter
        const project = yield* index.projectFor(organizationId, organizationId)
        const archived = DateTime.toDate(DateTime.nowUnsafe())
        yield* Effect.forEach(
          [
            indexedDocument("T-2"),
            indexedDocument("T-3", { status: ticketStatus("done") }),
            indexedDocument("T-4", { archivedAt: archived }),
            indexedDocument("T-1", {
              blockedBy: [ticketId("T-2"), ticketId("T-3"), ticketId("T-4")]
            }),
            indexedDocument("T-5", { relatedTo: [ticketId("T-1")] }),
            indexedDocument("T-6", {
              duplicateOf: ticketId("T-1"),
              archivedAt: archived
            }),
            indexedDocument("T-7", { blockedBy: [ticketId("T-99")] })
          ],
          (document) => writer.upsertTicket(project, document)
        )

        const blocked = (value: boolean) =>
          index
            .query(
              project,
              { blocked: value, sort: { key: "id", dir: "asc" } },
              { viewerId: "viewer", limit: 10 }
            )
            .pipe(Effect.map((rows) => rows.map(({ entry }) => entry.id)))

        expect(yield* blocked(true)).toEqual(["T-1"])
        expect(yield* blocked(false)).toEqual(["T-2", "T-3", "T-5", "T-7"])
        const [t1] = yield* index.list(project, ["T-1"])
        expect(t1?.openBlockerCount).toBe(1)
        expect(t1?.relatedCount).toBe(1)
        expect(t1?.duplicateCount).toBe(1)
        const [t6] = yield* index.list(project, ["T-6"])
        expect(t6?.duplicateCount).toBe(0)
        expect(t1?.links).toEqual({
          blockedBy: [
            { id: "T-2", open: true },
            { id: "T-3", open: false },
            { id: "T-4", open: false }
          ],
          blocking: [],
          related: [{ id: "T-5", open: true }]
        })
        const [t2] = yield* index.list(project, ["T-2"])
        expect(t2?.openBlockingCount).toBe(1)
        expect(t2?.links.blocking).toEqual([{ id: "T-1", open: true }])
        const [t5] = yield* index.list(project, ["T-5"])
        expect(t5?.relatedCount).toBe(1)

        const relations = yield* index.relationsOf(project, "T-1")
        expect(idsOf(relations.blockedBy)).toEqual(["T-2", "T-3", "T-4"])
        expect(idsOf(relations.related)).toEqual(["T-5"])
        expect(idsOf(relations.duplicates)).toEqual(["T-6"])
        expect(
          idsOf((yield* index.relationsOf(project, "T-2")).blocking)
        ).toEqual(["T-1"])
        expect((yield* index.relationsOf(project, "T-7")).blockedBy).toEqual([])

        yield* writer.upsertTicket(
          project,
          indexedDocument("T-2", { status: ticketStatus("done") })
        )
        expect(yield* blocked(true)).toEqual([])
      }).pipe(Effect.provide(TestLayer))
  )

  it.effect("filters on flagged tickets and returns the flag", () =>
    Effect.gen(function* () {
      const organizationId = `ticket-index-flag-${randomUUID()}`
      const projectId = randomUUID()
      yield* withClient(async (client) => {
        await client.query(
          `insert into organization (id, name, slug, created_at)
             values ($1, 'Ticket flags', $1, now())`,
          [organizationId]
        )
        await client.query(
          `insert into project_index
               (id, slug, organization_id, key, name, icon, color, created_by, created_at)
             values ($1, $2, $2, 'T', 'Ticket flags', 'folder', 'blue', 'test-user', now())`,
          [projectId, organizationId]
        )
      })
      yield* Effect.addFinalizer(() =>
        withClient((client) =>
          client.query("delete from organization where id = $1", [
            organizationId
          ])
        )
      )

      const index = yield* TicketIndex.TicketIndex
      const writer = yield* TicketIndexWriter.TicketIndexWriter
      const project = yield* index.projectFor(organizationId, organizationId)
      const flag = {
        reason: "Waiting on the customer",
        by: "user-1",
        at: DateTime.toDate(DateTime.makeUnsafe("2026-11-12T09:00:00.000Z"))
      }
      yield* Effect.forEach(
        [indexedDocument("T-1", { flag }), indexedDocument("T-2")],
        (document) => writer.upsertTicket(project, document)
      )

      const flagged = (value: boolean) =>
        index
          .query(
            project,
            { flagged: value, sort: { key: "id", dir: "asc" } },
            { viewerId: "viewer", limit: 10 }
          )
          .pipe(Effect.map((rows) => rows.map(({ entry }) => entry.id)))
      expect(yield* flagged(true)).toEqual(["T-1"])
      expect(yield* flagged(false)).toEqual(["T-2"])
      const [t1] = yield* index.list(project, ["T-1"])
      expect(t1?.flag).toEqual(flag)
      const [t2] = yield* index.list(project, ["T-2"])
      expect(t2?.flag).toBeNull()
    }).pipe(Effect.provide(TestLayer))
  )

  it.effect(
    "limits attach search to tickets that can move under the parent",
    () =>
      Effect.gen(function* () {
        const suffix = randomUUID()
        const organizationId = `ticket-index-attach-${suffix}`
        const orgSlug = `ticket-index-attach-${suffix}`
        const projectSlug = `ticket-index-attach-${suffix}`
        const projectId = randomUUID()
        yield* withClient(async (client) => {
          await client.query(
            `insert into organization (id, name, slug, created_at)
             values ($1, 'Ticket index attach', $2, now())`,
            [organizationId, orgSlug]
          )
          await client.query(
            `insert into project_index
               (id, slug, organization_id, key, name, icon, color, created_by, created_at)
             values ($1, $2, $3, 'T', 'Ticket index attach', 'folder', 'blue', 'test-user', now())`,
            [projectId, projectSlug, organizationId]
          )
        })
        yield* Effect.addFinalizer(() =>
          withClient((client) =>
            client.query("delete from organization where id = $1", [
              organizationId
            ])
          )
        )

        const index = yield* TicketIndex.TicketIndex
        const writer = yield* TicketIndexWriter.TicketIndexWriter
        const project = yield* index.projectFor(orgSlug, projectSlug)
        const epic = ticketId("T-1")
        const target = ticketId("T-4")
        yield* Effect.forEach(
          [
            indexedDocument("T-1", { type: TypeKey.make("epic") }),
            indexedDocument("T-2", { parent: epic }),
            indexedDocument("T-3", { parent: ticketId("T-2") }),
            indexedDocument("T-4", {}),
            indexedDocument("T-5", { parent: target }),
            indexedDocument("T-6", {})
          ],
          (document) => writer.upsertTicket(project, document)
        )

        const attachable = (parent: string, leavesOnly: boolean) =>
          index
            .query(
              project,
              { sort: { key: "id", dir: "asc" } },
              {
                viewerId: "viewer",
                attachableTo: { parent, leavesOnly },
                limit: 10
              }
            )
            .pipe(Effect.map((rows) => rows.map(({ entry }) => entry.id)))

        expect(yield* attachable(target, true)).toEqual(["T-3", "T-6"])
        expect(yield* attachable(epic, false)).toEqual([
          "T-3",
          "T-4",
          "T-5",
          "T-6"
        ])
      }).pipe(Effect.provide(TestLayer))
  )

  it.effect("orders rows exactly as a string compare of the order key", () =>
    Effect.gen(function* () {
      const suffix = randomUUID()
      const organizationId = `ticket-index-order-${suffix}`
      const orgSlug = `ticket-index-order-${suffix}`
      const projectSlug = `ticket-index-order-${suffix}`
      const projectId = randomUUID()
      yield* withClient(async (client) => {
        await client.query(
          `insert into organization (id, name, slug, created_at)
             values ($1, 'Ticket index order', $2, now())`,
          [organizationId, orgSlug]
        )
        await client.query(
          `insert into project_index
               (id, slug, organization_id, key, name, icon, color, estimation, created_by, created_at)
             values ($1, $2, $3, 'T', 'Ticket index order', 'folder', 'blue', 'points', 'test-user', now())`,
          [projectId, projectSlug, organizationId]
        )
      })
      yield* Effect.addFinalizer(() =>
        withClient((client) =>
          client.query("delete from organization where id = $1", [
            organizationId
          ])
        )
      )

      const earlier = DateTime.toDate(
        DateTime.makeUnsafe("2026-02-01T00:00:00.000Z")
      )
      const later = DateTime.toDate(
        DateTime.makeUnsafe("2026-02-02T00:00:00.000Z")
      )
      const documents = [
        indexedDocument("T-1", {
          title: "ab 1",
          priority: "med",
          estimate: { unit: "points", value: 13 },
          due: "2026-03-02",
          createdAt: earlier,
          updatedAt: later
        }),
        indexedDocument("T-2", {
          title: "ab",
          priority: "med",
          estimate: { unit: "points", value: 3 },
          due: "2026-03-01",
          createdAt: earlier,
          updatedAt: later
        }),
        indexedDocument("T-3", {
          title: "dup",
          priority: "high",
          estimate: { unit: "tshirt", value: "XL" },
          createdAt: earlier,
          updatedAt: earlier
        }),
        indexedDocument("T-4", {
          title: "dup",
          priority: "high",
          createdAt: later,
          updatedAt: earlier
        }),
        indexedDocument("T-5", {
          title: "Dup",
          priority: "low",
          createdAt: later,
          updatedAt: earlier
        }),
        indexedDocument("T-6", {
          title: "zz",
          priority: "low",
          createdAt: later,
          updatedAt: later
        })
      ]
      const index = yield* TicketIndex.TicketIndex
      const writer = yield* TicketIndexWriter.TicketIndexWriter
      const project = yield* index.projectFor(orgSlug, projectSlug)
      yield* Effect.forEach(documents, (document) =>
        writer.upsertTicket(project, document)
      )

      const sorts: ReadonlyArray<TicketSort> = [
        { key: "id", dir: "asc" },
        { key: "id", dir: "desc" },
        { key: "created", dir: "asc" },
        { key: "created", dir: "desc" },
        { key: "updated", dir: "asc" },
        { key: "updated", dir: "desc" },
        { key: "title", dir: "asc" },
        { key: "title", dir: "desc" },
        { key: "priority", dir: "asc" },
        { key: "priority", dir: "desc" },
        { key: "estimate", dir: "asc" },
        { key: "estimate", dir: "desc" },
        { key: "due", dir: "asc" },
        { key: "due", dir: "desc" }
      ]

      yield* Effect.forEach(sorts, (sort) =>
        Effect.gen(function* () {
          const rows = yield* index.query(
            project,
            { sort },
            { viewerId: "viewer", limit: documents.length }
          )
          expect(rows).toHaveLength(documents.length)

          const orderKeys = rows.map((row) => row.orderKey)
          expect(new Set(orderKeys).size).toBe(orderKeys.length)
          for (const row of rows) {
            expect(row.orderKey).toBe(
              `${row.sortValue}${TICKET_ORDER_KEY_SEPARATOR}${row.entry.id}`
            )
          }

          const byOrderKey = orderKeys.toSorted((a, b) =>
            a < b ? -1 : a > b ? 1 : 0
          )
          expect(orderKeys).toEqual(
            sort.dir === "asc" ? byOrderKey : byOrderKey.toReversed()
          )

          const walked: Array<string> = []
          let cursor: string | undefined
          for (let attempt = 0; attempt < documents.length; attempt++) {
            const page = yield* index.query(
              project,
              { sort, cursor },
              { viewerId: "viewer", limit: 2 }
            )
            if (page.length === 0) break
            walked.push(...page.map((row) => row.entry.id))
            const last = page[page.length - 1]
            cursor = encodeCursor({
              id: last.entry.id,
              sort: last.sortValue
            })
          }
          expect(walked).toEqual(rows.map((row) => row.entry.id))
          if (sort.key === "due") {
            expect(rows.map((row) => row.entry.due)).toEqual([
              ...(sort.dir === "asc"
                ? ["2026-03-01", "2026-03-02"]
                : ["2026-03-02", "2026-03-01"]),
              null,
              null,
              null,
              null
            ])
          }
        })
      )
    }).pipe(Effect.provide(TestLayer))
  )

  it.effect("matches estimate filters against the project's current unit", () =>
    Effect.gen(function* () {
      const suffix = randomUUID()
      const organizationId = `ticket-index-estimate-${suffix}`
      const orgSlug = `ticket-index-estimate-${suffix}`
      const projectSlug = `ticket-index-estimate-${suffix}`
      const projectId = randomUUID()
      yield* withClient(async (client) => {
        await client.query(
          `insert into organization (id, name, slug, created_at)
               values ($1, 'Ticket index estimate', $2, now())`,
          [organizationId, orgSlug]
        )
        await client.query(
          `insert into project_index
                 (id, slug, organization_id, key, name, icon, color, estimation, created_by, created_at)
               values ($1, $2, $3, 'T', 'Ticket index estimate', 'folder', 'blue', 'points', 'test-user', now())`,
          [projectId, projectSlug, organizationId]
        )
      })
      yield* Effect.addFinalizer(() =>
        withClient((client) =>
          client.query("delete from organization where id = $1", [
            organizationId
          ])
        )
      )

      const index = yield* TicketIndex.TicketIndex
      const writer = yield* TicketIndexWriter.TicketIndexWriter
      const project = yield* index.projectFor(orgSlug, projectSlug)
      yield* Effect.forEach(
        [
          indexedDocument("T-1", { estimate: { unit: "points", value: 4 } }),
          indexedDocument("T-2", { estimate: { unit: "tshirt", value: "M" } }),
          indexedDocument("T-3", { estimate: { unit: "time", minutes: 90 } }),
          indexedDocument("T-4")
        ],
        (document) => writer.upsertTicket(project, document)
      )

      const matching = (estimate: NonNullable<TicketFilter["estimate"]>) =>
        index
          .query(
            project,
            { sort: { key: "id", dir: "asc" }, estimate },
            { viewerId: "viewer", limit: 10 }
          )
          .pipe(Effect.map((rows) => rows.map((row) => row.entry.id)))

      expect(yield* matching(["any"])).toEqual(["T-1"])
      expect(yield* matching(["none"])).toEqual(["T-2", "T-3", "T-4"])
      expect(yield* matching(["stale"])).toEqual(["T-2", "T-3"])
      expect(yield* matching(["M"])).toEqual([])

      const entries = yield* index.list(project, ["T-2", "T-3"])
      expect(entries.map((entry) => entry.estimate)).toEqual([
        { unit: "tshirt", value: "M" },
        { unit: "time", minutes: 90 }
      ])

      yield* withClient((client) =>
        client.query(
          "update project_index set estimation = 'tshirt' where id = $1",
          [projectId]
        )
      )
      expect(yield* matching(["M"])).toEqual(["T-2"])
      expect(yield* matching(["stale"])).toEqual(["T-1", "T-3"])
    }).pipe(Effect.provide(TestLayer))
  )

  it.effect("keeps a due date the same calendar day in every read", () =>
    Effect.gen(function* () {
      const suffix = randomUUID()
      const name = `ticket-index-due-${suffix}`
      const projectId = randomUUID()
      yield* withClient(async (client) => {
        await client.query(
          `insert into organization (id, name, slug, created_at)
               values ($1, $1, $1, now())`,
          [name]
        )
        await client.query(
          `insert into project_index
                 (id, slug, organization_id, key, name, icon, color, created_by, created_at)
               values ($1, $2, $2, 'T', $2, 'folder', 'blue', 'test-user', now())`,
          [projectId, name]
        )
      })
      yield* Effect.addFinalizer(() =>
        withClient((client) =>
          client.query("delete from organization where id = $1", [name])
        )
      )
      const index = yield* TicketIndex.TicketIndex
      const myTickets = yield* MyTickets.MyTickets
      const writer = yield* TicketIndexWriter.TicketIndexWriter
      const project = yield* index.projectFor(name, name)
      yield* writer.upsertTicket(
        project,
        indexedDocument("T-1", { due: "2027-02-12", createdBy: "viewer" })
      )
      yield* writer.upsertTicket(project, indexedDocument("T-2"))

      const listed = yield* index.list(project)
      const touched = yield* myTickets.touchedBy([project], {
        viewerId: "viewer",
        gitProjectIds: [],
        limit: 10
      })
      expect(
        Object.fromEntries(listed.map((entry) => [entry.id, entry.due]))
      ).toEqual({ "T-1": "2027-02-12", "T-2": null })
      expect(touched.map(({ entry }) => entry.due)).toEqual(["2027-02-12"])
    }).pipe(Effect.provide(TestLayer))
  )

  it.effect(
    "splits assigned tickets into due soon, soonest first, and the rest",
    () =>
      Effect.gen(function* () {
        const suffix = randomUUID()
        const name = `ticket-index-due-soon-${suffix}`
        const viewerId = `viewer-${suffix}`
        yield* withClient(async (client) => {
          await client.query(
            `insert into organization (id, name, slug, created_at)
               values ($1, $1, $1, now())`,
            [name]
          )
          await client.query(
            `insert into project_index
                 (id, slug, organization_id, key, name, icon, color, created_by, created_at)
               values ($1, $2, $2, 'T', $2, 'folder', 'blue', 'test-user', now())`,
            [randomUUID(), name]
          )
        })
        yield* Effect.addFinalizer(() =>
          withClient((client) =>
            client.query("delete from organization where id = $1", [name])
          )
        )

        const index = yield* TicketIndex.TicketIndex
        const myTickets = yield* MyTickets.MyTickets
        const writer = yield* TicketIndexWriter.TicketIndexWriter
        const project = yield* index.projectFor(name, name)
        yield* Effect.forEach(
          [
            indexedDocument("T-1", { due: inDays(7) }),
            indexedDocument("T-2", { due: inDays(8) }),
            indexedDocument("T-3", { due: inDays(-30) }),
            indexedDocument("T-4", {
              due: inDays(0),
              status: ticketStatus("done")
            }),
            indexedDocument("T-5"),
            indexedDocument("T-6", { due: inDays(0) })
          ],
          (document) =>
            writer.upsertTicket(project, { ...document, assignees: [viewerId] })
        )

        const scope = {
          viewerId,
          doneAfter: isoDate("2020-01-01T00:00:00.000Z")
        }
        const sort = { key: "due", dir: "asc" } as const
        const soon = yield* myTickets.assignedTo([project], {
          ...scope,
          due: "soon",
          sort,
          limit: 2
        })
        expect(soon.map(({ entry }) => entry.id)).toEqual(["T-3", "T-6"])
        const next = yield* myTickets.assignedTo([project], {
          ...scope,
          due: "soon",
          sort,
          cursor: encodeCursor({
            id: soon[1].entry.id,
            sort: soon[1].sortValue
          }),
          limit: 10
        })
        expect(next.map(({ entry }) => entry.id)).toEqual(["T-1"])
        const rest = yield* myTickets.assignedTo([project], {
          ...scope,
          due: "rest",
          limit: 10
        })
        expect(rest.map(({ entry }) => entry.id).toSorted()).toEqual([
          "T-2",
          "T-4",
          "T-5"
        ])
      }).pipe(Effect.provide(TestLayer))
  )

  it.effect("judges due filters on the viewer's own day", () =>
    Effect.gen(function* () {
      const suffix = randomUUID()
      const name = `ticket-index-due-filter-${suffix}`
      const projectId = randomUUID()
      const viewers = [
        { id: `east-${suffix}`, timeZone: "Pacific/Kiritimati" },
        { id: `west-${suffix}`, timeZone: "Pacific/Pago_Pago" },
        { id: `unknown-${suffix}`, timeZone: null }
      ]
      yield* withClient(async (client) => {
        await client.query(
          `insert into organization (id, name, slug, created_at)
               values ($1, $1, $1, now())`,
          [name]
        )
        await client.query(
          `insert into project_index
                 (id, slug, organization_id, key, name, icon, color, created_by, created_at)
               values ($1, $2, $2, 'T', $2, 'folder', 'blue', 'test-user', now())`,
          [projectId, name]
        )
        for (const { id, timeZone } of viewers) {
          await client.query(
            `insert into "user" (id, name, email, email_verified, created_at, updated_at)
                 values ($1, $1, $1, true, now(), now())`,
            [id]
          )
          await client.query(
            "insert into user_settings (user_id, time_zone) values ($1, $2)",
            [id, timeZone]
          )
        }
        await client.query(
          `insert into project_status (project_id, slug, label, icon, color, phase, order_key, created_by)
               values ($1, 'shipped', 'Shipped', 'circle-check', 'green', 'finished', 'a0', $2)`,
          [projectId, viewers[0].id]
        )
      })
      yield* Effect.addFinalizer(() =>
        withClient(async (client) => {
          await client.query("delete from organization where id = $1", [name])
          await client.query('delete from "user" where id = any($1)', [
            viewers.map(({ id }) => id)
          ])
        })
      )

      const index = yield* TicketIndex.TicketIndex
      const writer = yield* TicketIndexWriter.TicketIndexWriter
      const project = yield* index.projectFor(name, name)
      const today = DateTime.nowUnsafe()
      const statuses = ["todo", "done", "shipped"]
      yield* Effect.forEach(
        Array.from({ length: 30 }, (_, day) => day - 12),
        (days, position) =>
          writer.upsertTicket(
            project,
            indexedDocument(`T-${position + 1}`, {
              status: ticketStatus(statuses[position % 4] ?? "todo"),
              due: DateTime.formatIsoDateUtc(DateTime.add(today, { days }))
            })
          )
      )
      yield* writer.upsertTicket(project, indexedDocument("T-31"))
      yield* writer.upsertTicket(
        project,
        indexedDocument("T-32", {
          due: "2020-01-01",
          archivedAt: isoDate("2026-01-01T00:00:00.000Z")
        })
      )
      const entries = (yield* index.list(project)).toSorted((a, b) =>
        a.id.localeCompare(b.id, "en", { numeric: true })
      )

      for (const { id, timeZone } of viewers) {
        const viewer = {
          id: userIdSchema(id),
          estimation: "off",
          phaseOf: statusPhaseLookup([{ slug: "shipped", phase: "finished" }]),
          today: new Intl.DateTimeFormat("sv-SE", {
            timeZone: timeZone ?? "UTC"
          }).format(DateTime.toDate(today))
        } satisfies TicketViewer
        for (const value of DueFilterValue.literals) {
          for (const archived of [false, true]) {
            const query = { due: [value], archived }
            const rows = yield* index.query(
              project,
              { sort: { key: "id", dir: "asc" }, ...query },
              { viewerId: id, limit: 100 }
            )
            expect(
              rows.map((row) => row.entry.id),
              `${value} in ${timeZone}`
            ).toEqual(
              entries
                .filter((entry) => matchesTicketQuery(entry, query, viewer))
                .map((entry) => entry.id)
            )
          }
        }
      }
    }).pipe(Effect.provide(TestLayer))
  )

  it.effect("sorts titles by code point, not by the server's locale", () =>
    Effect.gen(function* () {
      const suffix = randomUUID()
      const organizationId = `ticket-index-collate-${suffix}`
      const orgSlug = `ticket-index-collate-${suffix}`
      const projectSlug = `ticket-index-collate-${suffix}`
      const projectId = randomUUID()
      yield* withClient(async (client) => {
        await client.query(
          `insert into organization (id, name, slug, created_at)
             values ($1, 'Ticket index collate', $2, now())`,
          [organizationId, orgSlug]
        )
        await client.query(
          `insert into project_index
               (id, slug, organization_id, key, name, icon, color, created_by, created_at)
             values ($1, $2, $3, 'T', 'Ticket index collate', 'folder', 'blue', 'test-user', now())`,
          [projectId, projectSlug, organizationId]
        )
      })
      yield* Effect.addFinalizer(() =>
        withClient((client) =>
          client.query("delete from organization where id = $1", [
            organizationId
          ])
        )
      )

      const documents = [
        indexedDocument("T-1", { title: "Ecole" }),
        indexedDocument("T-2", { title: "École" }),
        indexedDocument("T-3", { title: "Edgar" }),
        indexedDocument("T-4", { title: "a b" }),
        indexedDocument("T-5", { title: "ab" }),
        indexedDocument("T-6", { title: "Z zz" })
      ]
      const index = yield* TicketIndex.TicketIndex
      const writer = yield* TicketIndexWriter.TicketIndexWriter
      const project = yield* index.projectFor(orgSlug, projectSlug)
      yield* Effect.forEach(documents, (document) =>
        writer.upsertTicket(project, document)
      )

      const ascending = yield* index.query(
        project,
        { sort: { key: "title", dir: "asc" } },
        { viewerId: "viewer", limit: documents.length }
      )
      expect(ascending.map(({ entry }) => entry.id)).toEqual([
        "T-4",
        "T-5",
        "T-1",
        "T-3",
        "T-6",
        "T-2"
      ])

      const byCodePoint = documents
        .toSorted((a, b) => {
          const left = a.title.toLowerCase()
          const right = b.title.toLowerCase()
          return left < right ? -1 : left > right ? 1 : 0
        })
        .map((document) => document.id)
      expect(ascending.map(({ entry }) => entry.id)).toEqual(byCodePoint)

      const descending = yield* index.query(
        project,
        { sort: { key: "title", dir: "desc" } },
        { viewerId: "viewer", limit: documents.length }
      )
      expect(descending.map(({ entry }) => entry.id)).toEqual(
        byCodePoint.toReversed()
      )

      const localeOrder = yield* withClient(async (client) => {
        const available = await client.query(
          "select 1 from pg_collation where collname = 'en-US-x-icu'"
        )
        if (available.rowCount === 0) return null
        const rows = await client.query<{ ticket_id: string }>(
          `select ticket_id from ticket_index
             where project_id = $1
             order by lower(title) collate "en-US-x-icu", ticket_id`,
          [projectId]
        )
        return rows.rows.map((row) => row.ticket_id)
      })
      if (localeOrder !== null) {
        expect(localeOrder).not.toEqual(byCodePoint)
      }

      const walked: Array<string> = []
      let cursor: string | undefined
      for (let attempt = 0; attempt < documents.length; attempt++) {
        const page = yield* index.query(
          project,
          { sort: { key: "title", dir: "asc" }, cursor },
          { viewerId: "viewer", limit: 2 }
        )
        if (page.length === 0) break
        walked.push(...page.map((row) => row.entry.id))
        const last = page[page.length - 1]
        cursor = encodeCursor({ id: last.entry.id, sort: last.sortValue })
      }
      expect(walked).toEqual(byCodePoint)
    }).pipe(Effect.provide(TestLayer))
  )

  it.effect(
    "reads a single row's order key from the list query's own key",
    () =>
      Effect.gen(function* () {
        const suffix = randomUUID()
        const organizationId = `ticket-index-single-${suffix}`
        const orgSlug = `ticket-index-single-${suffix}`
        const projectSlug = `ticket-index-single-${suffix}`
        const projectId = randomUUID()
        yield* withClient(async (client) => {
          await client.query(
            `insert into organization (id, name, slug, created_at)
             values ($1, 'Ticket index single', $2, now())`,
            [organizationId, orgSlug]
          )
          await client.query(
            `insert into project_index
               (id, slug, organization_id, key, name, icon, color, created_by, created_at)
             values ($1, $2, $3, 'T', 'Ticket index single', 'folder', 'blue', 'test-user', now())`,
            [projectId, projectSlug, organizationId]
          )
        })
        yield* Effect.addFinalizer(() =>
          withClient((client) =>
            client.query("delete from organization where id = $1", [
              organizationId
            ])
          )
        )

        const documents = [
          indexedDocument("T-1", { title: "École", priority: "high" }),
          indexedDocument("T-2", { title: "ab 1", priority: "low" }),
          indexedDocument("T-30", { title: "dup", priority: "med" })
        ]
        const index = yield* TicketIndex.TicketIndex
        const writer = yield* TicketIndexWriter.TicketIndexWriter
        const project = yield* index.projectFor(orgSlug, projectSlug)
        yield* Effect.forEach(documents, (document) =>
          writer.upsertTicket(project, document)
        )

        const sorts: ReadonlyArray<TicketSort> = [
          { key: "id", dir: "asc" },
          { key: "id", dir: "desc" },
          { key: "created", dir: "asc" },
          { key: "updated", dir: "desc" },
          { key: "title", dir: "asc" },
          { key: "title", dir: "desc" },
          { key: "priority", dir: "asc" },
          { key: "priority", dir: "desc" }
        ]

        yield* Effect.forEach(sorts, (sort) =>
          Effect.gen(function* () {
            const rows = yield* index.query(
              project,
              { sort },
              { viewerId: "viewer", limit: documents.length }
            )
            yield* Effect.forEach(rows, (row) =>
              Effect.gen(function* () {
                const single = yield* index.orderKeyFor(
                  project,
                  row.entry.id,
                  sort
                )
                expect(single).toBe(row.orderKey)
              })
            )
          })
        )

        expect(
          yield* index.orderKeyFor(project, "T-nope", {
            key: "title",
            dir: "asc"
          })
        ).toBeNull()
      }).pipe(Effect.provide(TestLayer))
  )
})

const sortedById = <A extends Readonly<{ id: string }>>(
  entries: ReadonlyArray<A>
) => entries.toSorted((a, b) => a.id.localeCompare(b.id))

const seedStatusProject = (ranks: Readonly<Record<string, string>> = {}) =>
  Effect.gen(function* () {
    const organizationId = `neighbors-${randomUUID()}`
    const projectId = randomUUID()
    const viewerId = `neighbors-viewer-${randomUUID()}`
    yield* withClient(async (client) => {
      await client.query(
        "insert into organization (id, name, slug, created_at) values ($1, $1, $1, now())",
        [organizationId]
      )
      await client.query(
        "insert into project_index (id, slug, organization_id, key, name, icon, color, created_by, created_at) values ($1, $2, $2, 'T', 'Test', 'folder', 'blue', 'test-user', now())",
        [projectId, organizationId]
      )
      await client.query(
        `insert into "user" (id, name, email, created_at, updated_at)
         values ($1, 'Viewer', $2, now(), now())`,
        [viewerId, `${viewerId}@example.com`]
      )
      await client.query(
        `insert into project_status (project_id, slug, label, icon, color, phase, order_key, created_by)
         values ($1, 'in_progress', 'In progress', 'Circle', '#e0a03b', 'started', 'a1', $2),
                ($1, 'todo', 'Todo', 'Circle', '#a3a3a3', 'unstarted', 'a0', $2)`,
        [projectId, viewerId]
      )
    })
    yield* Effect.addFinalizer(() =>
      withClient(async (client) => {
        await client.query("delete from organization where id = $1", [
          organizationId
        ])
        await client.query('delete from "user" where id = $1', [viewerId])
      })
    )
    const index = yield* TicketIndex.TicketIndex
    const writer = yield* TicketIndexWriter.TicketIndexWriter
    const project = yield* index.projectFor(organizationId, organizationId)
    yield* Effect.forEach(
      [
        indexedDocument("T-1", { status: ticketStatus("in_progress") }),
        indexedDocument("T-2", { status: ticketStatus("todo") }),
        indexedDocument("T-3", { status: ticketStatus("todo") }),
        indexedDocument("T-4", { status: ticketStatus("in_progress") })
      ],
      (document) =>
        writer.upsertTicket(project, {
          ...document,
          rank: TicketRank.make(ranks[document.id] ?? "a0")
        })
    )
    return { index, project }
  })

const projectEntryIds = (
  rows: ReadonlyArray<{
    entry: { id: string }
    project: { slug: string }
  }>
) => rows.map(({ project, entry }) => `${project.slug}:${entry.id}`)

const dateAt = (iso: string) => DateTime.toDate(DateTime.makeUnsafe(iso))

describe.skipIf(!databaseUrl)("TicketIndex Postgres across projects", () => {
  it.effect(
    "finds a viewer's assigned and touched tickets across projects",
    () =>
      Effect.gen(function* () {
        const suffix = randomUUID()
        const organizationId = `ticket-index-org-${suffix}`
        const orgSlug = `ticket-index-org-${suffix}`
        const alphaSlug = `ticket-index-alpha-${suffix}`
        const betaSlug = `ticket-index-beta-${suffix}`
        const hiddenSlug = `ticket-index-hidden-${suffix}`
        const viewerId = `viewer-${suffix}`
        yield* withClient(async (client) => {
          await client.query(
            `insert into organization (id, name, slug, created_at)
               values ($1, 'Ticket index org', $2, now())`,
            [organizationId, orgSlug]
          )
          for (const [slug, key] of [
            [alphaSlug, "AL"],
            [betaSlug, "BE"],
            [hiddenSlug, "HI"]
          ] as const) {
            await client.query(
              `insert into project_index
                   (id, slug, organization_id, key, name, icon, color, created_by, created_at)
                 values ($1, $2, $3, $4, $2, 'folder', 'blue', 'test-user', now())`,
              [randomUUID(), slug, organizationId, key]
            )
          }
          await client.query(
            `insert into "user" (id, name, email, created_at, updated_at)
               values ($1, 'Viewer', $2, now(), now())`,
            [viewerId, `${viewerId}@example.com`]
          )
        })
        yield* Effect.addFinalizer(() =>
          withClient(async (client) => {
            await client.query(
              "delete from comment_index where author_id = $1",
              [viewerId]
            )
            await client.query("delete from organization where id = $1", [
              organizationId
            ])
            await client.query('delete from "user" where id = $1', [viewerId])
          })
        )

        const index = yield* TicketIndex.TicketIndex
        const myTickets = yield* MyTickets.MyTickets
        const writer = yield* TicketIndexWriter.TicketIndexWriter
        const [alpha, beta, hidden] = yield* Effect.forEach(
          [alphaSlug, betaSlug, hiddenSlug],
          (slug) => index.projectFor(orgSlug, slug)
        )
        yield* Effect.forEach(
          [
            [
              alpha,
              indexedDocument("AL-1", {
                assignees: [viewerId],
                updatedAt: dateAt("2026-03-05T00:00:00.000Z")
              })
            ],
            [
              alpha,
              indexedDocument("AL-2", {
                status: ticketStatus("done"),
                assignees: [viewerId],
                updatedAt: dateAt("2026-02-01T00:00:00.000Z")
              })
            ],
            [
              alpha,
              indexedDocument("AL-3", {
                createdBy: viewerId,
                updatedAt: dateAt("2026-03-02T00:00:00.000Z")
              })
            ],
            [
              alpha,
              indexedDocument("AL-4", {
                assignees: [viewerId],
                archivedAt: dateAt("2026-03-01T00:00:00.000Z"),
                updatedAt: dateAt("2026-03-06T00:00:00.000Z")
              })
            ],
            [
              beta,
              indexedDocument("BE-1", {
                status: ticketStatus("done"),
                assignees: ["someone-else", viewerId],
                updatedAt: dateAt("2026-03-04T00:00:00.000Z")
              })
            ],
            [
              beta,
              indexedDocument("BE-2", {
                updatedAt: dateAt("2026-03-03T00:00:00.000Z")
              })
            ],
            [
              beta,
              indexedDocument("BE-3", {
                updatedAt: dateAt("2026-03-07T00:00:00.000Z")
              })
            ],
            [
              hidden,
              indexedDocument("HI-1", {
                assignees: [viewerId],
                updatedAt: dateAt("2026-03-08T00:00:00.000Z")
              })
            ]
          ] as const,
          ([project, document]) => writer.upsertTicket(project, document)
        )
        yield* withClient((client) =>
          client.query(
            `insert into comment_index (id, project_id, ticket_id, origin, author_kind, author_id)
               values ($1, $2, 'BE-2', 'native', 'user', $3)`,
            [`comment-${suffix}`, beta.projectId, viewerId]
          )
        )

        const visible = [alpha, beta]

        const assigned = yield* myTickets.assignedTo(visible, {
          viewerId,
          doneAfter: dateAt("2026-03-01T00:00:00.000Z"),
          limit: 10
        })
        expect(projectEntryIds(assigned)).toEqual([
          `${alphaSlug}:AL-1`,
          `${betaSlug}:BE-1`
        ])

        const firstPage = yield* myTickets.assignedTo(visible, {
          viewerId,
          doneAfter: dateAt("2026-01-01T00:00:00.000Z"),
          limit: 1
        })
        expect(projectEntryIds(firstPage)).toEqual([`${alphaSlug}:AL-1`])
        const rest = yield* myTickets.assignedTo(visible, {
          viewerId,
          doneAfter: dateAt("2026-01-01T00:00:00.000Z"),
          cursor: encodeCursor({
            id: firstPage[0].entry.id,
            sort: firstPage[0].sortValue
          }),
          limit: 10
        })
        expect(projectEntryIds(rest)).toEqual([
          `${betaSlug}:BE-1`,
          `${alphaSlug}:AL-2`
        ])

        const touched = yield* myTickets.touchedBy(visible, {
          viewerId,
          gitProjectIds: [],
          limit: 10
        })
        expect(projectEntryIds(touched)).toEqual([
          `${betaSlug}:BE-2`,
          `${alphaSlug}:AL-3`,
          `${alphaSlug}:AL-1`,
          `${betaSlug}:BE-1`,
          `${alphaSlug}:AL-2`
        ])

        yield* withClient((client) =>
          client.query(
            `insert into ticket_activity
               (id, project_id, ticket_id, occurred_at, actor_kind, actor_user_id, actor_source, cause, change)
             values
               (gen_random_uuid(), $1, 'AL-2', '2030-01-01T00:00:00Z', 'user', $3, null, null,
                 jsonb_build_object('kind', 'assignees_changed', 'added', jsonb_build_array($3::text), 'removed', '[]'::jsonb)),
               (gen_random_uuid(), $1, 'AL-2', '2029-12-31T00:00:00Z', 'user', $3, null, null,
                 '{"kind":"status_changed","from":"todo","to":"in_progress"}'),
               (gen_random_uuid(), $1, 'AL-1', '2030-01-03T00:00:00Z', 'user', $3, null, null,
                 '{"kind":"assignees_changed","added":["someone-else"],"removed":[]}'),
               (gen_random_uuid(), $2, 'BE-1', '2030-01-02T00:00:00Z', 'system', null, 'github', 'git_automation',
                 '{"kind":"status_changed","from":"in_progress","to":"done"}')`,
            [alpha.projectId, beta.projectId, viewerId]
          )
        )
        const withoutGit = yield* myTickets.touchedBy(visible, {
          viewerId,
          gitProjectIds: [],
          limit: 10
        })
        expect(projectEntryIds(withoutGit)).toEqual([
          `${alphaSlug}:AL-2`,
          `${betaSlug}:BE-2`,
          `${alphaSlug}:AL-3`,
          `${alphaSlug}:AL-1`,
          `${betaSlug}:BE-1`
        ])
        expect(withoutGit[0].assignedEvent?.actor).toEqual({
          kind: "user",
          userId: viewerId
        })
        expect(withoutGit[0].statusEvent?.change).toEqual({
          kind: "status_changed",
          from: "todo",
          to: "in_progress"
        })
        expect(withoutGit[4].statusEvent).toBeNull()

        const withGit = yield* myTickets.touchedBy(visible, {
          viewerId,
          gitProjectIds: [beta.projectId],
          limit: 10
        })
        expect(projectEntryIds(withGit).slice(0, 2)).toEqual([
          `${betaSlug}:BE-1`,
          `${alphaSlug}:AL-2`
        ])
        expect(withGit[0].statusEvent?.change).toEqual({
          kind: "status_changed",
          from: "in_progress",
          to: "done"
        })

        const allTime = {
          viewerId,
          doneAfter: dateAt("2026-01-01T00:00:00.000Z")
        }
        const statusCounts = yield* myTickets.countAssignedByStatus(
          visible,
          allTime
        )
        expect(
          statusCounts
            .map(
              ({ project, status, count }) =>
                `${project.slug}:${status}=${count}`
            )
            .toSorted()
        ).toEqual(
          [
            `${alphaSlug}:done=1`,
            `${alphaSlug}:todo=1`,
            `${betaSlug}:done=1`
          ].toSorted()
        )
        const previews = yield* myTickets.assignedPerProject(visible, {
          ...allTime,
          perProject: 1
        })
        expect(
          previews
            .map(({ project, total, entries }) => [
              project.slug,
              total,
              entries.map((entry) => entry.id)
            ])
            .toSorted((a, b) => String(a[0]).localeCompare(String(b[0])))
        ).toEqual(
          [
            [alphaSlug, 2, ["AL-1"]],
            [betaSlug, 1, ["BE-1"]]
          ].toSorted((a, b) => String(a[0]).localeCompare(String(b[0])))
        )

        expect(
          projectEntryIds(
            yield* myTickets.assignedTo(visible, {
              viewerId,
              doneAfter: null,
              limit: 10
            })
          )
        ).toEqual([`${alphaSlug}:AL-1`])

        const searched = { ...allTime, q: "al-2" }
        expect(
          projectEntryIds(
            yield* myTickets.assignedTo(visible, { ...searched, limit: 10 })
          )
        ).toEqual([`${alphaSlug}:AL-2`])
        expect(
          (yield* myTickets.countAssignedByStatus(visible, searched)).map(
            ({ project, count }) => `${project.slug}=${count}`
          )
        ).toEqual([`${alphaSlug}=1`])
        expect(
          (yield* myTickets.assignedPerProject(visible, {
            ...searched,
            perProject: 5
          })).map(({ project, total }) => `${project.slug}=${total}`)
        ).toEqual([`${alphaSlug}=1`])

        const hasComment = new Map(
          touched.map(({ entry, lastCommentAt }) => [
            entry.id,
            lastCommentAt !== null
          ])
        )
        expect(hasComment.get(ticketId("BE-2"))).toBe(true)
        expect(hasComment.get(ticketId("AL-1"))).toBe(false)

        expect(
          yield* myTickets.assignedTo([], {
            viewerId,
            doneAfter: dateAt("2026-01-01T00:00:00.000Z"),
            limit: 10
          })
        ).toEqual([])

        yield* withClient((client) =>
          client.query(
            `insert into project_status (project_id, slug, label, icon, color, phase, order_key, created_by)
               values ($1, 'done', 'Done', 'CircleCheck', '#22c55e', 'finished', 'a2', $2),
                      ($1, 'wont_do', 'Won''t do', 'Ban', '#a3a3a3', 'finished', 'a3', $2),
                      ($1, 'review', 'Review', 'Eye', '#e0a03b', 'started', 'a1V', $2)`,
            [alpha.projectId, viewerId]
          )
        )
        yield* Effect.forEach(
          [
            indexedDocument("AL-5", {
              status: ticketStatus("wont_do"),
              assignees: [viewerId],
              updatedAt: dateAt("2026-02-15T00:00:00.000Z")
            }),
            indexedDocument("AL-6", {
              status: ticketStatus("review"),
              assignees: [viewerId],
              updatedAt: dateAt("2026-02-16T00:00:00.000Z")
            })
          ],
          (document) => writer.upsertTicket(alpha, document)
        )
        const withPhases = yield* myTickets.assignedTo(visible, {
          viewerId,
          doneAfter: dateAt("2026-03-01T00:00:00.000Z"),
          limit: 10
        })
        expect(projectEntryIds(withPhases)).toEqual([
          `${alphaSlug}:AL-1`,
          `${betaSlug}:BE-1`,
          `${alphaSlug}:AL-6`
        ])
      }).pipe(Effect.provide(TestLayer))
  )
  describe("sequence", () => {
    const byId = { sort: { key: "id", dir: "asc" } } as const
    const sortById = { sort: byId.sort }

    it.effect(
      "orders status sections in status order, then the view's sort",
      () =>
        Effect.gen(function* () {
          const { index, project } = yield* seedStatusProject()
          const found = yield* index.sequence(project, byId, {
            viewerId: "viewer",
            sections: TicketIndex.TicketIndexSectionOrder.status(),
            within: sortById
          })
          expect(found).toEqual([
            { id: "T-2", title: "T-2" },
            { id: "T-3", title: "T-3" },
            { id: "T-1", title: "T-1" },
            { id: "T-4", title: "T-4" }
          ])
        }).pipe(Effect.provide(TestLayer))
    )

    it.effect("orders explicit sections by their position in the list", () =>
      Effect.gen(function* () {
        const { index, project } = yield* seedStatusProject()
        const found = yield* index.sequence(project, byId, {
          viewerId: "viewer",
          sections: TicketIndex.TicketIndexSectionOrder.explicit({
            sections: [
              {
                key: "G-2",
                members: { sprints: [], tickets: ["T-3"], outsideSprints: null }
              },
              { key: "ungrouped" }
            ]
          }),
          within: sortById
        })
        expect(idsOf(found)).toEqual(["T-3", "T-1", "T-2", "T-4"])
      }).pipe(Effect.provide(TestLayer))
    )

    it.effect(
      "orders manual sections by rank in byte order, then by ticket id",
      () =>
        Effect.gen(function* () {
          const { index, project } = yield* seedStatusProject({
            "T-1": "a0",
            "T-4": "Zz"
          })
          const found = yield* index.sequence(project, byId, {
            viewerId: "viewer",
            sections: TicketIndex.TicketIndexSectionOrder.status(),
            within: { sort: { key: "manual", dir: "asc" } }
          })
          expect(idsOf(found)).toEqual(["T-2", "T-3", "T-4", "T-1"])
        }).pipe(Effect.provide(TestLayer))
    )

    it.effect(
      "nests manual board children across statuses without hiding children of filtered parents",
      () =>
        Effect.gen(function* () {
          const { index, project } = yield* seedStatusProject({
            "T-1": "a0",
            "T-2": "a2",
            "T-4": "a3",
            "T-3": "a4"
          })
          const writer = yield* TicketIndexWriter.TicketIndexWriter
          yield* writer.upsertTicket(
            project,
            indexedDocument("T-5", {
              parent: ticketId("T-1"),
              type: TypeKey.make("bug"),
              status: ticketStatus("todo"),
              rank: TicketRank.make("a1")
            })
          )
          const find = (status?: TicketFilter["status"]) =>
            index.sequence(
              project,
              { ...byId, subTickets: "nested", status },
              {
                viewerId: "viewer",
                ticketIds: ["T-1", "T-2", "T-3", "T-4", "T-5"],
                sections: TicketIndex.TicketIndexSectionOrder.status(),
                within: {
                  sort: { key: "manual", dir: "asc" },
                  nestAcrossSections: true
                }
              }
            )
          expect(idsOf(yield* find())).toEqual(["T-2", "T-3", "T-1", "T-4"])
          expect(idsOf(yield* find([ticketStatus("todo")]))).toEqual([
            "T-5",
            "T-2",
            "T-3"
          ])
        }).pipe(Effect.provide(TestLayer))
    )

    it.effect("topRank is the lowest rank in byte order", () =>
      Effect.gen(function* () {
        const { index, project } = yield* seedStatusProject({
          "T-1": "a0",
          "T-2": "a2",
          "T-3": "a4",
          "T-4": "Zz"
        })
        expect(yield* index.topRank(project)).toBe("Zz")
      }).pipe(Effect.provide(TestLayer))
    )

    it.effect(
      "rankGap spans the anchor and its neighbour on that side, skipping the moving ticket",
      () =>
        Effect.gen(function* () {
          const { index, project } = yield* seedStatusProject({
            "T-1": "a0",
            "T-2": "a2",
            "T-3": "a4",
            "T-4": "Zz"
          })
          expect([
            yield* index.rankGap(project, "T-2", "after", "T-1"),
            yield* index.rankGap(project, "T-2", "before", "T-3"),
            yield* index.rankGap(project, "T-2", "after", "T-3"),
            yield* index.rankGap(project, "T-9", "after", "T-1")
          ]).toStrictEqual([
            { lower: "a2", upper: "a4" },
            { lower: "a0", upper: "a2" },
            { lower: "a2", upper: null },
            null
          ])
        }).pipe(Effect.provide(TestLayer))
    )

    it.effect("leaves out tickets the view filters out", () =>
      Effect.gen(function* () {
        const { index, project } = yield* seedStatusProject()
        const found = yield* index.sequence(
          project,
          { ...byId, status: [ticketStatus("todo")] },
          {
            viewerId: "viewer",
            sections: TicketIndex.TicketIndexSectionOrder.status(),
            within: sortById
          }
        )
        expect(idsOf(found)).toEqual(["T-2", "T-3"])
      }).pipe(Effect.provide(TestLayer))
    )
  })
  it.effect(
    "resolves mentions across projects and finds a ticket by any id it has moved from",
    () =>
      Effect.gen(function* () {
        const suffix = randomUUID()
        const organizationId = `moved-${suffix}`
        const otherOrganizationId = `moved-other-${suffix}`
        yield* withClient(async (client) => {
          for (const id of [organizationId, otherOrganizationId]) {
            await client.query(
              "insert into organization (id, name, slug, created_at) values ($1, $1, $1, now())",
              [id]
            )
          }
          await client.query(
            `insert into project_index
               (id, slug, organization_id, key, name, icon, color, created_by, created_at)
             values
               ($1, 'inbox', $4, 'T', 'Inbox', 'folder', 'blue', 'test-user', now()),
               ($2, 'product', $4, 'PRD', 'Product', 'folder', 'blue', 'test-user', now()),
               ($3, 'product', $5, 'PRD', 'Elsewhere', 'folder', 'blue', 'test-user', now())`,
            [
              randomUUID(),
              randomUUID(),
              randomUUID(),
              organizationId,
              otherOrganizationId
            ]
          )
        })
        yield* Effect.addFinalizer(() =>
          withClient((client) =>
            client.query("delete from organization where id = any($1)", [
              [organizationId, otherOrganizationId]
            ])
          )
        )

        const index = yield* TicketIndex.TicketIndex
        const writer = yield* TicketIndexWriter.TicketIndexWriter
        const inbox = yield* index.projectFor(organizationId, "inbox")
        const product = yield* index.projectFor(organizationId, "product")
        const elsewhere = yield* index.projectFor(
          otherOrganizationId,
          "product"
        )
        yield* writer.upsertTicket(inbox, indexedDocument("T-1"))
        yield* writer.upsertTicket(inbox, indexedDocument("T-50"))
        yield* writer.upsertTicket(
          product,
          indexedDocument("PRD-7", {
            movedFrom: ["inbox/T-5", "product/PRD-2"]
          })
        )
        yield* writer.upsertTicket(elsewhere, indexedDocument("PRD-9"))

        expect(
          yield* index.mentionableIds(inbox, [
            "T-1",
            "T-5",
            "T-2",
            "product/PRD-7",
            "product/PRD-2",
            "product/PRD-9",
            "inbox/T-50",
            "nowhere/T-1"
          ])
        ).toEqual(
          new Set([
            "T-1",
            "T-5",
            "product/PRD-7",
            "product/PRD-2",
            "inbox/T-50"
          ])
        )
        expect(yield* index.mentionableIds(product, ["PRD-7", "T-1"])).toEqual(
          new Set(["PRD-7"])
        )

        expect(yield* index.movedTo(inbox, "T-5")).toEqual({
          projectSlug: "product",
          ticketId: "PRD-7"
        })
        expect(yield* index.movedTo(product, "PRD-2")).toEqual({
          projectSlug: "product",
          ticketId: "PRD-7"
        })
        expect(yield* index.movedTo(inbox, "T-50")).toBeNull()
        expect(yield* index.movedTo(elsewhere, "PRD-2")).toBeNull()
      }).pipe(Effect.provide(TestLayer))
  )

  it.effect("lists titles of the project's open tickets only", () =>
    Effect.gen(function* () {
      const suffix = randomUUID()
      const organizationId = `ticket-index-titles-${suffix}`
      const projectId = randomUUID()
      yield* withClient(async (client) => {
        await client.query(
          `insert into organization (id, name, slug, created_at)
             values ($1, 'Ticket index titles', $1, now())`,
          [organizationId]
        )
        await client.query(
          `insert into project_index
               (id, slug, organization_id, key, name, icon, color, created_by, created_at)
             values ($1, $2, $2, 'T', 'Ticket index titles', 'folder', 'blue', 'test-user', now())`,
          [projectId, organizationId]
        )
      })
      yield* Effect.addFinalizer(() =>
        withClient((client) =>
          client.query("delete from organization where id = $1", [
            organizationId
          ])
        )
      )

      const index = yield* TicketIndex.TicketIndex
      const writer = yield* TicketIndexWriter.TicketIndexWriter
      const project = yield* index.projectFor(organizationId, organizationId)
      yield* Effect.forEach(
        [
          indexedDocument("T-1", {
            title: "Typed",
            type: TypeKey.make("bug"),
            status: ticketStatus("done")
          }),
          indexedDocument("T-2", { title: "Untyped" }),
          indexedDocument("T-3", {
            title: "Archived",
            archivedAt: DateTime.toDate(DateTime.nowUnsafe())
          })
        ],
        (document) => writer.upsertTicket(project, document)
      )

      expect(yield* index.archivedIds(project)).toEqual(["T-3"])
      const titles = yield* index.titles(project)
      expect(titles.toSorted((a, b) => a.id.localeCompare(b.id))).toEqual([
        { id: "T-1", title: "Typed", status: "done", type: "bug" },
        { id: "T-2", title: "Untyped", status: "todo", type: null }
      ])
    }).pipe(Effect.scoped, Effect.provide(TestLayer))
  )

  it.effect("leaves unchanged branch and relation rows untouched", () =>
    Effect.gen(function* () {
      const suffix = randomUUID()
      const organizationId = `ticket-index-rows-${suffix}`
      const projectId = randomUUID()
      yield* withClient(async (client) => {
        await client.query(
          `insert into organization (id, name, slug, created_at)
             values ($1, 'Ticket index rows', $1, now())`,
          [organizationId]
        )
        await client.query(
          `insert into project_index
               (id, slug, organization_id, key, name, icon, color, created_by, created_at)
             values ($1, $2, $2, 'T', 'Ticket index rows', 'folder', 'blue', 'test-user', now())`,
          [projectId, organizationId]
        )
      })
      yield* Effect.addFinalizer(() =>
        withClient((client) =>
          client.query("delete from organization where id = $1", [
            organizationId
          ])
        )
      )

      const index = yield* TicketIndex.TicketIndex
      const writer = yield* TicketIndexWriter.TicketIndexWriter
      const project = yield* index.projectFor(organizationId, organizationId)
      const rowVersions = withClient(async (client) => {
        const branches = await client.query<{ key: string; xmin: string }>(
          `select branch as key, xmin::text from ticket_branch
             where project_id = $1 and ticket_id = 'T-1' order by branch`,
          [projectId]
        )
        const relations = await client.query<{ key: string; xmin: string }>(
          `select kind || ':' || to_ticket_id as key, xmin::text from ticket_relation_index
             where project_id = $1 and from_ticket_id = 'T-1' order by 1`,
          [projectId]
        )
        return {
          branches: Object.fromEntries(
            branches.rows.map((row) => [row.key, row.xmin])
          ),
          relations: Object.fromEntries(
            relations.rows.map((row) => [row.key, row.xmin])
          )
        }
      })

      const document = indexedDocument("T-1", {
        branch: "api",
        stack: [
          { branch: "ui", base: "api", pr: 8, prState: "open" },
          { branch: "docs", base: "ui" }
        ],
        blockedBy: [ticketId("T-2")],
        relatedTo: [ticketId("T-3")]
      })
      yield* Effect.forEach(
        [
          indexedDocument("T-2"),
          indexedDocument("T-3"),
          indexedDocument("T-4")
        ],
        (other) => writer.upsertTicket(project, other)
      )
      yield* writer.upsertTicket(project, document)
      const before = yield* rowVersions

      yield* writer.upsertTicket(project, { ...document, title: "Renamed" })
      expect(yield* rowVersions).toEqual(before)

      yield* writer.upsertTicket(project, {
        ...document,
        stack: [
          { branch: "ui", base: "api", pr: 8, prState: "merged" },
          { branch: "docs", base: "ui" }
        ],
        relatedTo: [ticketId("T-4")]
      })
      const after = yield* rowVersions
      expect(Object.keys(after.branches)).toEqual(["docs", "ui"])
      expect(after.branches.docs).toBe(before.branches.docs)
      expect(after.branches.ui).not.toBe(before.branches.ui)
      expect(Object.keys(after.relations)).toEqual([
        "blocked_by:T-2",
        "related:T-4"
      ])
      expect(after.relations["blocked_by:T-2"]).toBe(
        before.relations["blocked_by:T-2"]
      )
    }).pipe(Effect.scoped, Effect.provide(TestLayer))
  )

  it.effect("lists git entries as the stored rows, without counts", () =>
    Effect.gen(function* () {
      const suffix = randomUUID()
      const organizationId = `ticket-index-git-${suffix}`
      const projectId = randomUUID()
      yield* withClient(async (client) => {
        await client.query(
          `insert into organization (id, name, slug, created_at)
             values ($1, 'Ticket index git', $1, now())`,
          [organizationId]
        )
        await client.query(
          `insert into project_index
               (id, slug, organization_id, key, name, icon, color, created_by, created_at)
             values ($1, $2, $2, 'T', 'Ticket index git', 'folder', 'blue', 'test-user', now())`,
          [projectId, organizationId]
        )
      })
      yield* Effect.addFinalizer(() =>
        withClient((client) =>
          client.query("delete from organization where id = $1", [
            organizationId
          ])
        )
      )

      const index = yield* TicketIndex.TicketIndex
      const writer = yield* TicketIndexWriter.TicketIndexWriter
      const project = yield* index.projectFor(organizationId, organizationId)
      yield* Effect.forEach(
        [
          indexedDocument("T-1", { branch: "feat/T-1" }),
          indexedDocument("T-2", { parent: ticketId("T-1") }),
          indexedDocument("T-3", {
            archivedAt: DateTime.toDate(DateTime.nowUnsafe())
          })
        ],
        (document) => writer.upsertTicket(project, document)
      )

      const full = sortedById(yield* index.list(project))
      const git = sortedById(yield* index.gitEntries(project))
      expect(git).toEqual(
        full.map(
          ({
            parent: _parent,
            subTicketCount: _subTicketCount,
            subTicketDoneCount: _subTicketDoneCount,
            subTicketsInSection: _subTicketsInSection,
            openBlockerCount: _openBlockerCount,
            openBlockingCount: _openBlockingCount,
            relatedCount: _relatedCount,
            duplicateCount: _duplicateCount,
            links: _links,
            ...entry
          }) => entry
        )
      )
      expect(git.map((entry) => entry.id)).toEqual(["T-1", "T-2", "T-3"])
    }).pipe(Effect.scoped, Effect.provide(TestLayer))
  )

  it.effect(
    "previews each project's latest assigned tickets with the full count",
    () =>
      Effect.gen(function* () {
        const organizationId = yield* seedRebuildProject
        const index = yield* TicketIndex.TicketIndex
        const myTickets = yield* MyTickets.MyTickets
        const writer = yield* TicketIndexWriter.TicketIndexWriter
        const project = yield* index.projectFor(organizationId, organizationId)
        yield* Effect.forEach(
          ["T-1", "T-2", "T-3"],
          (id, day) =>
            writer.upsertTicket(
              project,
              indexedDocument(id, {
                assignees: ["viewer"],
                updatedAt: isoDate(`2026-01-0${day + 1}T00:00:00.000Z`)
              })
            ),
          { discard: true }
        )
        yield* writer.upsertTicket(project, indexedDocument("T-4"))

        const previews = yield* myTickets.assignedPerProject([project], {
          viewerId: "viewer",
          doneAfter: null,
          perProject: 2
        })

        expect(
          previews.map((preview) => ({
            total: preview.total,
            ids: preview.entries.map((entry) => entry.id)
          }))
        ).toEqual([{ total: 3, ids: ["T-3", "T-2"] }])
      }).pipe(Effect.scoped, Effect.provide(TestLayer))
  )

  it.effect(
    "lists touched tickets by the viewer's latest activity, untimed last",
    () =>
      Effect.gen(function* () {
        const organizationId = yield* seedRebuildProject
        const index = yield* TicketIndex.TicketIndex
        const myTickets = yield* MyTickets.MyTickets
        const writer = yield* TicketIndexWriter.TicketIndexWriter
        const project = yield* index.projectFor(organizationId, organizationId)
        yield* Effect.forEach(
          [
            indexedDocument("T-1", {
              createdBy: "viewer",
              createdAt: isoDate("2026-01-01T00:00:00.000Z")
            }),
            indexedDocument("T-2", { assignees: ["viewer"] }),
            indexedDocument("T-3", {
              createdBy: "viewer",
              createdAt: isoDate("2026-03-01T00:00:00.000Z")
            }),
            indexedDocument("T-4")
          ],
          (document) => writer.upsertTicket(project, document),
          { discard: true }
        )

        const touched = (limit: number) =>
          myTickets
            .touchedBy([project], {
              viewerId: "viewer",
              gitProjectIds: [],
              limit
            })
            .pipe(Effect.map((rows) => rows.map((row) => row.entry.id)))

        expect(yield* touched(10)).toEqual(["T-3", "T-1", "T-2"])
        expect(yield* touched(2)).toEqual(["T-3", "T-1"])
      }).pipe(Effect.scoped, Effect.provide(TestLayer))
  )

  it.effect(
    "finds touched tickets whose latest activity is newer than the viewer's own",
    () =>
      Effect.gen(function* () {
        const organizationId = yield* seedRebuildProject
        const index = yield* TicketIndex.TicketIndex
        const myTickets = yield* MyTickets.MyTickets
        const writer = yield* TicketIndexWriter.TicketIndexWriter
        const project = yield* index.projectFor(organizationId, organizationId)
        const stale = {
          createdAt: isoDate("2025-12-01T00:00:00.000Z"),
          updatedAt: isoDate("2025-12-01T00:00:00.000Z")
        }
        yield* Effect.forEach(
          [
            indexedDocument("T-1", {
              createdBy: "viewer",
              createdAt: isoDate("2026-01-01T00:00:00.000Z"),
              updatedAt: isoDate("2026-01-01T00:00:00.000Z")
            }),
            indexedDocument("T-2", {
              createdBy: "viewer",
              createdAt: isoDate("2026-01-02T00:00:00.000Z"),
              updatedAt: isoDate("2026-01-02T00:00:00.000Z")
            }),
            indexedDocument("T-5", { ...stale, assignees: ["viewer"] }),
            indexedDocument("T-6", stale),
            indexedDocument("T-7", { ...stale, assignees: ["viewer"] })
          ],
          (document) => writer.upsertTicket(project, document),
          { discard: true }
        )
        yield* withClient((client) =>
          client.query(
            `insert into ticket_activity
               (id, project_id, ticket_id, occurred_at, actor_kind, actor_source, cause, change)
             values
               (gen_random_uuid(), $1, 'T-5', '2026-03-01T00:00:00Z', 'system', 'automation', null,
                 '{"kind":"status_changed","from":"todo","to":"in_progress"}'),
               (gen_random_uuid(), $1, 'T-5', '2026-04-01T00:00:00Z', 'system', 'automation', null,
                 '{"kind":"status_changed","from":"in_progress","to":"done"}'),
               (gen_random_uuid(), $1, 'T-6', '2026-05-01T00:00:00Z', 'system', 'automation', null,
                 '{"kind":"assignees_changed","added":["viewer"],"removed":[]}'),
               (gen_random_uuid(), $1, 'T-7', '2026-06-01T00:00:00Z', 'system', 'github', 'git_automation',
                 '{"kind":"status_changed","from":"todo","to":"done"}')`,
            [project.projectId]
          )
        )

        const touched = yield* myTickets.touchedBy([project], {
          viewerId: "viewer",
          gitProjectIds: [],
          limit: 2
        })

        expect(touched.map((row) => row.entry.id)).toEqual(["T-5", "T-2"])
        expect(touched[0].statusEvent?.occurredAt.toISOString()).toBe(
          "2026-04-01T00:00:00.000Z"
        )
      }).pipe(Effect.scoped, Effect.provide(TestLayer))
  )

  it.effect("breaks touched activity ties by update time, then ticket id", () =>
    Effect.gen(function* () {
      const organizationId = yield* seedRebuildProject
      const index = yield* TicketIndex.TicketIndex
      const myTickets = yield* MyTickets.MyTickets
      const writer = yield* TicketIndexWriter.TicketIndexWriter
      const project = yield* index.projectFor(organizationId, organizationId)
      yield* Effect.forEach(
        [
          ["T-1", "2026-02-03T00:00:00.000Z"],
          ["T-2", "2026-02-02T00:00:00.000Z"],
          ["T-3", "2026-02-02T00:00:00.000Z"],
          ["T-4", "2026-02-01T00:00:00.000Z"]
        ] as const,
        ([id, updatedAt]) =>
          writer.upsertTicket(
            project,
            indexedDocument(id, {
              createdBy: "viewer",
              createdAt: isoDate("2026-01-01T00:00:00.000Z"),
              updatedAt: isoDate(updatedAt)
            })
          ),
        { discard: true }
      )

      const touched = yield* myTickets.touchedBy([project], {
        viewerId: "viewer",
        gitProjectIds: [],
        limit: 3
      })

      expect(touched.map((row) => row.entry.id)).toEqual(["T-1", "T-3", "T-2"])
    }).pipe(Effect.scoped, Effect.provide(TestLayer))
  )

  it.effect("counts and finds tickets by tag", () =>
    Effect.gen(function* () {
      const organizationId = yield* seedRebuildProject
      const index = yield* TicketIndex.TicketIndex
      const writer = yield* TicketIndexWriter.TicketIndexWriter
      const project = yield* index.projectFor(organizationId, organizationId)
      yield* Effect.forEach(
        [
          indexedDocument("T-1", { tags: [tagName("bug"), tagName("ui")] }),
          indexedDocument("T-2", { tags: [tagName("bug")] }),
          indexedDocument("T-3")
        ],
        (document) => writer.upsertTicket(project, document),
        { discard: true }
      )

      expect(yield* index.tagUsageCounts(project)).toEqual({ bug: 2, ui: 1 })
      expect(
        [...(yield* index.findTicketIdsByTag(project, "bug"))].toSorted()
      ).toEqual(["T-1", "T-2"])
    }).pipe(Effect.scoped, Effect.provide(TestLayer))
  )
})
