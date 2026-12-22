import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import * as BunServices from "@effect/platform-bun/BunServices"
import { it } from "@effect/vitest"
import { BUILTIN_TYPE_KEYS, EMPTY_TICKET_RELATIONS, TypeKey } from "@pp/shared"
import {
  Forbidden,
  ActivityActor,
  GroupColor,
  GroupId,
  type Group,
  ProjectKey,
  TagName,
  TicketId,
  TicketStatus,
  type UserSummary,
  UserId,
  ProjectScope,
  TicketChanged
} from "@pp/shared"
import * as Config from "effect/Config"
import * as ConfigProvider from "effect/ConfigProvider"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import { expect } from "vitest"

import { databaseLayer } from "../../test/database"
import * as Access from "../access/Access"
import { projectScope } from "../access/testing"
import {
  recordingActivityLayer,
  type RecordedActivity
} from "../activity/testing"
import * as Attachments from "../attachments/Attachments"
import * as FigmaLinks from "../figma/FigmaLinks"
import * as TicketBranchIndex from "../git/TicketBranchIndex"
import * as ProjectGithub from "../github/ProjectGithub"
import * as Groups from "../groups/Groups"
import * as Library from "../library/Library"
import * as KeyedLock from "../locks/KeyedLock"
import * as Markdown from "../markdown/Markdown"
import { FinishedStatuses } from "../projects/FinishedStatuses"
import * as ProjectDocs from "../projects/ProjectDocs"
import * as ProjectMembers from "../projects/ProjectMembers"
import * as Projects from "../projects/Projects"
import * as Users from "../users/Users"
import { AgentAssignees } from "./AgentAssignees"
import { entryFromDocument, fakeRanks } from "./testing"
import * as TicketCommands from "./TicketCommands"
import * as TicketDocs from "./TicketDocs"
import * as TicketDocumentLock from "./ticketDocumentLock"
import * as TicketIndex from "./TicketIndex"
import * as TicketView from "./TicketView"

const decodeProjectKey = Schema.decodeUnknownSync(ProjectKey)
const decodeTagName = Schema.decodeUnknownSync(TagName)
const decodeStatus = Schema.decodeUnknownSync(TicketStatus)
const decodeGroupId = Schema.decodeUnknownSync(GroupId)
const decodeGroupColor = Schema.decodeUnknownSync(GroupColor)
const decodeTicketId = Schema.decodeUnknownSync(TicketId)
const decodeUserId = Schema.decodeUnknownSync(UserId)

function unexpected(method: string) {
  return Effect.die(new Error(`unexpected ${method} call`))
}

const ticketIndexProject = {
  orgSlug: "org",
  organizationId: "org-1",
  projectId: "project-1",
  slug: "p"
}

const sprintAssignments: Array<{
  ticketId: string
  sprintId: string | null
}> = []
const sprintMemberships = new Map<string, string>()
const sprintTicketOrders = new Map<string, Array<string>>()
const completedSprints = new Set<string>()
const indexed = new Map<string, TicketDocs.TicketDocument>()
const groupTimestamp = DateTime.toDate(
  DateTime.makeUnsafe("2026-09-13T00:00:00.000Z")
)

let sprintAssignable = true
let failSprintAssignmentAt = Number.POSITIVE_INFINITY
let sprintAssignmentAttempts = 0
let nextTicketNumber = 1
let failUpsertAfter = Number.POSITIVE_INFINITY
let upserts = 0
let beforeSprintAssignment: Effect.Effect<void, never, ActivityActor> =
  Effect.void
let afterSprintAssignment: (
  id: string,
  sprint: GroupId | null
) => Effect.Effect<void> = () => Effect.void

const FakeProjects = Layer.mergeAll(
  Layer.succeed(Projects.Projects, {
    list: () => unexpected("Projects.list"),
    listPaged: () => unexpected("Projects.listPaged"),
    create: () => unexpected("Projects.create"),
    get: () => unexpected("Projects.get"),
    key: () => Effect.succeed(decodeProjectKey("T")),
    update: () => unexpected("Projects.update"),
    updateSetup: () => unexpected("Projects.updateSetup"),
    remove: () => unexpected("Projects.remove")
  } satisfies Projects.Projects["Service"]),
  Layer.mock(ProjectGithub.ProjectGithub, {
    integrations: () => Effect.succeed([])
  }),
  Layer.mock(ProjectMembers.ProjectMembers, {
    memberIds: () => Effect.succeed(new Set(["user-1", "user-2"]))
  })
)

const FakeGroups = Layer.succeed(Groups.Groups, {
  list: () =>
    Effect.sync(() => {
      return [...sprintTicketOrders].map(
        ([sprintId, tickets]) =>
          ({
            id: decodeGroupId(sprintId),
            name: sprintId,
            kind: "sprint",
            color: decodeGroupColor("#777777"),
            tickets: tickets.map((ticketId) => decodeTicketId(ticketId)),
            startsAt: null,
            endsAt: null,
            completedAt: null,
            createdBy: "user-1",
            createdAt: groupTimestamp,
            updatedAt: groupTimestamp
          }) satisfies Group
      )
    }),
  documents: () =>
    Effect.sync(() =>
      [...sprintTicketOrders.keys()].map((sprintId) => ({
        id: decodeGroupId(sprintId),
        name: sprintId,
        kind: "sprint" as const,
        color: decodeGroupColor("#777777"),
        tickets: [],
        startsAt: null,
        endsAt: null,
        completedAt: completedSprints.has(sprintId) ? groupTimestamp : null,
        createdBy: "user-1",
        createdAt: groupTimestamp,
        updatedAt: groupTimestamp,
        body: ""
      }))
    ),
  withSprints: (use) => use(new Map()),
  listPaged: () => unexpected("Groups.listPaged"),
  listSprintsPaged: () => unexpected("Groups.listSprintsPaged"),
  get: () => unexpected("Groups.get"),
  create: () => unexpected("Groups.create"),
  update: () => unexpected("Groups.update"),
  updateTickets: () => unexpected("Groups.updateTickets"),
  addTickets: () => unexpected("Groups.addTickets"),
  removeTickets: () => unexpected("Groups.removeTickets"),
  complete: () => unexpected("Groups.complete"),
  remove: () => unexpected("Groups.remove"),
  ensureSprintAssignable: () =>
    Effect.suspend(() => (sprintAssignable ? Effect.void : new Forbidden())),
  setSprintMembership: (ticketId, sprintId, options) =>
    Effect.gen(function* () {
      const before = beforeSprintAssignment
      beforeSprintAssignment = Effect.void
      yield* before
      if (
        options?.from !== undefined &&
        (sprintMemberships.get(ticketId) ?? null) !== options.from
      ) {
        return yield* new TicketChanged({ kind: "sprint_membership_changed" })
      }
      sprintAssignmentAttempts += 1
      if (sprintAssignmentAttempts === failSprintAssignmentAt) {
        return yield* new Markdown.MarkdownError({
          cause: new Error("sprint write failed"),
          message: "sprint write failed"
        })
      }
      sprintAssignments.push({ ticketId, sprintId })
      for (const [id, tickets] of sprintTicketOrders) {
        sprintTicketOrders.set(
          id,
          tickets.filter((candidate) => candidate !== ticketId)
        )
      }
      if (sprintId === null) sprintMemberships.delete(ticketId)
      else {
        sprintMemberships.set(ticketId, sprintId)
        sprintTicketOrders.set(sprintId, [
          ...(sprintTicketOrders.get(sprintId) ?? []),
          ticketId
        ])
      }
      return yield* afterSprintAssignment(ticketId, sprintId)
    }),
  removeTicketFromAllGroups: () => Effect.void
} satisfies Groups.Groups["Service"])

const fakeUser = (id: string) =>
  ({
    id: decodeUserId(id),
    email: `${id}@example.com`,
    name: id,
    username: null,
    image: null
  }) satisfies UserSummary

const FakeUsers = Layer.succeed(Users.Users, {
  findByEmail: () => unexpected("Users.findByEmail"),
  findManyByIds: (ids) => Effect.succeed(ids.map(fakeUser)),
  identitiesByIds: () => unexpected("Users.identitiesByIds")
} satisfies Users.Users["Service"])

const FakeTicketIndex = Layer.succeed(TicketIndex.TicketIndex, {
  projectsFor: () => Effect.succeed([]),
  assignedTo: () => Effect.succeed([]),
  touchedBy: () => Effect.succeed([]),
  countAssignedByStatus: () => Effect.succeed([]),
  assignedPerProject: () => Effect.succeed([]),
  projectFor: () => Effect.succeed(ticketIndexProject),
  list: (_project, ids) =>
    Effect.sync(() =>
      [...indexed.values()]
        .filter((document) => ids === undefined || ids.includes(document.id))
        .map((document) => entryFromDocument(document, (id) => indexed.get(id)))
    ),
  detailMeta: (_project, ids) =>
    Effect.sync(
      () =>
        new Map(
          [...indexed.values()]
            .filter((document) => ids.includes(document.id))
            .map((document) => {
              const entry = entryFromDocument(document, (id) => indexed.get(id))
              return [
                entry.id,
                {
                  id: entry.id,
                  title: entry.title,
                  status: entry.status,
                  type: entry.type,
                  branchDeletedAt: entry.branchDeletedAt,
                  subTicketCount: entry.subTicketCount,
                  subTicketDoneCount: entry.subTicketDoneCount
                }
              ] as const
            })
        )
    ),
  gitEntries: () => Effect.succeed([]),
  archivedIds: () => Effect.succeed([]),
  titles: () => Effect.succeed([]),
  query: () => Effect.succeed([]),
  querySections: () => Effect.succeed(new Map()),
  sequence: () => Effect.succeed([]),
  orderKeyFor: () => Effect.succeed(null),
  ...fakeRanks(indexed),
  count: () => Effect.succeed({ total: 0, byStatus: {} }),
  listIds: () => Effect.succeed([]),
  sprintTickets: () => Effect.succeed([]),
  existingIds: () => Effect.succeed(new Set()),
  mentionableIds: () => Effect.succeed(new Set()),
  movedTo: () => Effect.succeed(null),
  reserveTicketNumber: () => Effect.sync(() => nextTicketNumber++),
  projectKeys: () => Effect.succeed({ current: "", former: [] }),
  syncFormerKeys: () => Effect.succeed([]),
  tagUsageCounts: () => Effect.succeed({}),
  findTicketIdsByTag: () => Effect.succeed([]),
  findTicketIdsByStatus: () => Effect.succeed([]),
  upsertTicket: (_project, document) =>
    Effect.suspend(() => {
      upserts += 1
      if (upserts > failUpsertAfter)
        return Effect.die(new Error("index write failed"))
      indexed.set(document.id, document)
      if (document.sprint === undefined) sprintMemberships.delete(document.id)
      else sprintMemberships.set(document.id, document.sprint)
      return Effect.void
    }),
  relationsOf: () => Effect.succeed(EMPTY_TICKET_RELATIONS),
  relationsOfMany: () => Effect.succeed(new Map()),
  relationEdges: () => Effect.succeed([]),
  deleteTicket: () => Effect.void
} satisfies TicketIndex.TicketIndex["Service"])

const FakeTicketBranchIndex = Layer.succeed(
  TicketBranchIndex.TicketBranchIndex,
  {
    findTicketsByBranch: () => Effect.succeed([]),
    findStackLayers: () => Effect.succeed([]),
    stacksFor: () => Effect.succeed(new Map()),
    findMergesAwaiting: () => Effect.succeed([]),
    isRepositoryBranchAttached: () => Effect.succeed(false),
    getBranchDeletedAt: () => Effect.succeed(null),
    markBranchStale: () => Effect.succeed([]),
    clearBranchStale: () => Effect.void
  }
)

const FakeAttachments = Layer.succeed(Attachments.Attachments, {
  prepare: () => unexpected("Attachments.prepare"),
  commit: () => unexpected("Attachments.commit"),
  storeBytes: () => unexpected("Attachments.storeBytes"),
  resolveForServing: () => unexpected("Attachments.resolveForServing"),
  reconcile: () => Effect.void,
  orphanProject: () => unexpected("Attachments.orphanProject"),
  listForOrg: () => unexpected("Attachments.listForOrg"),
  summarizeForOrg: () => unexpected("Attachments.summarizeForOrg"),
  deleteForOrg: () => unexpected("Attachments.deleteForOrg"),
  missingIds: () => Effect.succeed([]),
  reapOnce: () => unexpected("Attachments.reapOnce"),
  dedupeOnce: () => unexpected("Attachments.dedupeOnce")
} satisfies Attachments.Attachments["Service"])

const FakeFigmaLinks = Layer.succeed(FigmaLinks.FigmaLinks, {
  reconcileTicket: () => Effect.void,
  listForTicket: () => unexpected("FigmaLinks.listForTicket"),
  resolveThumbnailUrl: () => unexpected("FigmaLinks.resolveThumbnailUrl")
} satisfies FigmaLinks.FigmaLinks["Service"])

const FakeDb = databaseLayer(({ sql }) =>
  Effect.sync(() => {
    if (sql.includes('from "project_index"')) return [["project-1"]]
    if (sql.includes('from "project_tag"')) return [["ui"]]
    if (sql.includes('from "project_status"'))
      return [["todo"], ["in_progress"], ["done"]]
    throw new Error(`Unexpected SQL: ${sql}`)
  })
)

const PassthroughLibrary = Layer.mock(Library.Library, {
  syncedResolver: () => Effect.succeed((body) => Effect.succeed(body)),
  typeKeys: () => Effect.succeed(new Set<string>(BUILTIN_TYPE_KEYS)),
  expandForCreate: () => Effect.succeed({ body: "", priority: null, tags: [] })
})

const TestLayer = Layer.unwrap(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const tmpRoot = yield* fs.makeTempDirectoryScoped({
      prefix: "projectproject-split-"
    })
    return TicketCommands.layer.pipe(
      Layer.provide(TicketView.layer),
      Layer.provide(Layer.mock(ProjectDocs.ProjectDocs, {})),
      Layer.provide(Layer.mock(Access.Access, {})),
      Layer.provide(PassthroughLibrary),
      Layer.provideMerge(TicketDocs.layer),
      Layer.provideMerge(recordingActivityLayer(recordedActivity)),
      Layer.provide(FakeAttachments),
      Layer.provide(FakeFigmaLinks),
      Layer.provide(FakeProjects),
      Layer.provide(FakeGroups),
      Layer.provide(FakeUsers),
      Layer.provide(FakeTicketIndex),
      Layer.provide(FakeTicketBranchIndex),
      Layer.provide(FakeDb),
      Layer.provide(TicketDocumentLock.layer),
      Layer.provide(Layer.mergeAll(KeyedLock.layer, FinishedStatuses.baseline)),
      Layer.merge(
        Layer.succeed(
          ProjectScope,
          projectScope("member", "pm", {
            orgSlug: "org",
            slug: "p",
            projectId: "p",
            organizationId: "org"
          })
        )
      ),
      Layer.provide(Markdown.layer),
      Layer.provideMerge(
        ConfigProvider.layer(
          ConfigProvider.fromUnknown({ PROJECTS_DIR: tmpRoot })
        )
      )
    )
  })
).pipe(Layer.provideMerge(Layer.merge(BunServices.layer, BunCrypto.layer)))

const recordedActivity: Array<RecordedActivity> = []

const splitActivity = () =>
  recordedActivity
    .flatMap((batch) => batch.changes)
    .filter((entry) => entry.change.kind === "split")

const resetFakes = Effect.sync(() => {
  recordedActivity.length = 0
  sprintAssignments.length = 0
  sprintMemberships.clear()
  sprintTicketOrders.clear()
  completedSprints.clear()
  sprintAssignable = true
  failSprintAssignmentAt = Number.POSITIVE_INFINITY
  sprintAssignmentAttempts = 0
  nextTicketNumber = 1
  upserts = 0
  failUpsertAfter = Number.POSITIVE_INFINITY
  indexed.clear()
  beforeSprintAssignment = Effect.void
  afterSprintAssignment = () => Effect.void
})

const ticketFile = (root: string, path: Path.Path, id: string) =>
  path.join(root, "orgs", "org", "projects", "p", "tickets", `${id}.md`)

const result = (
  title: string,
  type: "feat" | "bug" | "chore",
  assignees: ReadonlyArray<string> = []
) => ({
  title,
  type: TypeKey.make(type),
  status: decodeStatus("in_progress"),
  priority: "high" as const,
  sprintId: null,
  assignees
})

const putInSprint = (id: string, sprintId: GroupId) =>
  Effect.gen(function* () {
    const docs = yield* TicketDocs.TicketDocs
    const document = yield* docs.read("org", "p", id)
    yield* docs.write("org", "p", id, { ...document, sprint: sprintId })
    sprintMemberships.set(id, sprintId)
  })

const seedOriginal = Effect.gen(function* () {
  const tickets = yield* TicketCommands.TicketCommands
  return yield* tickets.create({
    title: "Rework the detail page",
    type: TypeKey.make("feat"),
    priority: "high",
    status: decodeStatus("in_progress"),
    tags: [decodeTagName("ui")],
    assignees: ["user-1"],
    body: "Frontend and backend can move independently."
  })
})

it.effect(
  "split keeps another member's T3 Code on the original but can't copy it",
  () =>
    Effect.gen(function* () {
      yield* resetFakes
      const tickets = yield* TicketCommands.TicketCommands
      const docs = yield* TicketDocs.TicketDocs
      const original = yield* seedOriginal
      const theirs = "agent:t3code:user-2"
      yield* docs.write("org", "p", original.id, {
        ...(yield* docs.read("org", "p", original.id)),
        assignees: [theirs]
      })

      const copied = yield* tickets
        .split(original.id, {
          results: [
            result("Detail page layout", "feat", [theirs]),
            result("Sidebar API", "feat", [theirs])
          ]
        })
        .pipe(Effect.flip)
      const outcome = yield* tickets.split(original.id, {
        results: [
          result("Detail page layout", "feat", [theirs]),
          result("Sidebar API", "feat")
        ]
      })

      expect(copied).toMatchObject({
        _tag: "AgentAssigneeRefused",
        reason: "not_yours"
      })
      expect(outcome.retained.assignees).toEqual([theirs])
    }).pipe(Effect.provide(TestLayer))
)

it.effect("split starts each result that newly gets your T3 Code", () =>
  Effect.gen(function* () {
    yield* resetFakes
    const tickets = yield* TicketCommands.TicketCommands
    const original = yield* seedOriginal
    const mine = "agent:t3code:user-1"
    const started: Array<string> = []

    const outcome = yield* tickets
      .split(original.id, {
        results: [
          result("Detail page layout", "feat", [mine]),
          result("Sidebar API", "feat", [mine]),
          result("Docs", "chore")
        ]
      })
      .pipe(
        Effect.provideService(AgentAssignees, {
          connected: () => Effect.succeed(true),
          assigned: (id) => Effect.sync(() => started.push(id))
        })
      )

    expect(started).toEqual([original.id, outcome.created[0]?.id])
  }).pipe(Effect.provide(TestLayer))
)

it.effect("split retains the original and creates the remaining tickets", () =>
  Effect.gen(function* () {
    yield* resetFakes
    const tickets = yield* TicketCommands.TicketCommands
    const docs = yield* TicketDocs.TicketDocs
    const original = yield* seedOriginal

    const outcome = yield* tickets.split(original.id, {
      results: [
        result("Detail page layout", "feat", ["user-1"]),
        result("Sidebar API", "feat"),
        result("View preference migration", "chore")
      ]
    })

    expect(outcome.retained.id).toBe(original.id)
    expect(outcome.retained.title).toBe("Detail page layout")
    expect(outcome.retained.body.trim()).toBe(original.body.trim())
    expect(outcome.created).toHaveLength(2)

    const [first, second] = outcome.created
    expect(first.title).toBe("Sidebar API")
    expect(second.type).toBe("chore")

    for (const created of outcome.created) {
      expect(created.splitFrom).toBe(original.id)
      expect(created.status).toBe("in_progress")
      expect(created.priority).toBe("high")
      expect(created.tags).toEqual(["ui"])
      expect(created.body).toBe(
        `Split from [${original.id}](mention:ticket/${original.id})\n`
      )
      const stored = yield* docs.read("org", "p", created.id)
      expect(stored.branchAutoLinkDisabled).toBe(true)
      expect(stored.branch).toBeNull()
    }

    expect(sprintAssignments).toEqual(
      outcome.created.map((created) => ({
        ticketId: created.id,
        sprintId: null
      }))
    )
    expect(splitActivity()).toEqual([
      {
        ticketId: original.id,
        change: {
          kind: "split",
          into: outcome.created.map((created) => created.id)
        }
      }
    ])
  }).pipe(Effect.provide(TestLayer))
)

it.effect("split ranks the new tickets directly below the original", () =>
  Effect.gen(function* () {
    yield* resetFakes
    const tickets = yield* TicketCommands.TicketCommands
    const below = yield* tickets.create({
      title: "Below",
      type: TypeKey.make("chore")
    })
    const original = yield* seedOriginal

    const outcome = yield* tickets.split(original.id, {
      results: [
        result("Detail page layout", "feat"),
        result("Sidebar API", "feat"),
        result("View preference migration", "chore")
      ]
    })
    const ranks = [
      outcome.retained.rank,
      ...outcome.created.map((created) => created.rank),
      below.rank
    ]
    expect(ranks).toStrictEqual(ranks.toSorted())
    expect(new Set(ranks).size).toBe(4)
  }).pipe(Effect.provide(TestLayer))
)

it.effect(
  "split keeps the new tickets in the original's epic, with its due date",
  () =>
    Effect.gen(function* () {
      yield* resetFakes
      const tickets = yield* TicketCommands.TicketCommands
      const docs = yield* TicketDocs.TicketDocs
      const original = yield* seedOriginal
      const epicId = decodeTicketId("T-99")
      const stored = yield* docs.read("org", "p", original.id)
      indexed.set(epicId, {
        ...stored,
        id: epicId,
        title: "Launch",
        type: TypeKey.make("epic")
      })
      yield* docs.write("org", "p", original.id, {
        ...stored,
        parent: epicId,
        due: "2027-02-12"
      })

      const outcome = yield* tickets.split(original.id, {
        results: [
          result("Detail page layout", "feat"),
          result("Sidebar API", "feat")
        ]
      })

      expect(outcome.retained.parent?.id).toBe(epicId)
      expect(outcome.created.map((created) => created.parent?.id)).toEqual([
        epicId
      ])
      expect(outcome.retained.due).toBe("2027-02-12")
      expect(outcome.created.map((created) => created.due)).toEqual([
        "2027-02-12"
      ])
    }).pipe(Effect.provide(TestLayer))
)

it.effect("split rejects fewer than two results", () =>
  Effect.gen(function* () {
    yield* resetFakes
    const tickets = yield* TicketCommands.TicketCommands
    const original = yield* seedOriginal

    const attempt = yield* Effect.result(
      tickets.split(original.id, {
        results: [result("Only one", "feat")]
      })
    )

    expect(attempt).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "Validation" }
    })
  }).pipe(Effect.provide(TestLayer))
)

it.effect("split refuses a sprint the caller may not change", () =>
  Effect.gen(function* () {
    yield* resetFakes
    sprintAssignable = false
    const tickets = yield* TicketCommands.TicketCommands
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const root = yield* Config.String("PROJECTS_DIR")
    const original = yield* seedOriginal

    const attempt = yield* Effect.result(
      tickets.split(original.id, {
        results: [
          {
            ...result("Detail page layout", "feat"),
            sprintId: decodeGroupId("G-1")
          },
          { ...result("Sidebar API", "feat"), sprintId: decodeGroupId("G-1") }
        ]
      })
    )

    expect(attempt).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "Forbidden" }
    })
    expect(sprintAssignments).toEqual([])
    expect(yield* fs.exists(ticketFile(root, path, "T-2"))).toBe(false)
  }).pipe(Effect.provide(TestLayer))
)

it.effect("split restores the original when a later write fails", () =>
  Effect.gen(function* () {
    yield* resetFakes
    const tickets = yield* TicketCommands.TicketCommands
    const docs = yield* TicketDocs.TicketDocs
    const original = yield* seedOriginal

    failUpsertAfter = upserts + 2

    yield* Effect.exit(
      tickets.split(original.id, {
        results: [
          result("Detail page layout", "feat"),
          result("Sidebar API", "feat"),
          result("View preference migration", "chore")
        ]
      })
    )

    const restored = yield* docs.read("org", "p", original.id)
    expect(restored.title).toBe(original.title)
    expect(restored.assignees).toEqual(original.assignees)
    expect(restored.branchAutoLinkDisabled).toBeUndefined()
  }).pipe(Effect.provide(TestLayer))
)

it.effect("split removes created tickets when the original update fails", () =>
  Effect.gen(function* () {
    yield* resetFakes
    const tickets = yield* TicketCommands.TicketCommands
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const root = yield* Config.String("PROJECTS_DIR")
    const original = yield* seedOriginal

    failUpsertAfter = upserts + 2

    const outcome = yield* Effect.exit(
      tickets.split(original.id, {
        results: [
          result("Detail page layout", "feat"),
          result("Sidebar API", "feat"),
          result("View preference migration", "chore")
        ]
      })
    )

    expect(outcome._tag).toBe("Failure")
    expect(yield* fs.exists(ticketFile(root, path, original.id))).toBe(true)
    expect(yield* fs.exists(ticketFile(root, path, "T-2"))).toBe(false)
    expect(yield* fs.exists(ticketFile(root, path, "T-3"))).toBe(false)
  }).pipe(Effect.provide(TestLayer))
)

it.effect(
  "split rolls back ticket and sprint writes when membership fails",
  () =>
    Effect.gen(function* () {
      yield* resetFakes
      const tickets = yield* TicketCommands.TicketCommands
      const docs = yield* TicketDocs.TicketDocs
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const root = yield* Config.String("PROJECTS_DIR")
      const original = yield* seedOriginal
      const originalSprintId = decodeGroupId("G-1")
      yield* putInSprint(original.id, originalSprintId)
      sprintTicketOrders.set(originalSprintId, ["T-10", original.id, "T-9"])
      failSprintAssignmentAt = 2

      const outcome = yield* Effect.result(
        tickets.split(original.id, {
          results: [
            result("Detail page layout", "feat"),
            { ...result("Sidebar API", "feat"), sprintId: originalSprintId },
            {
              ...result("View preference migration", "chore"),
              sprintId: originalSprintId
            }
          ]
        })
      )

      expect(outcome).toMatchObject({
        _tag: "Failure",
        failure: { _tag: "MarkdownError" }
      })
      const restored = yield* docs.read("org", "p", original.id)
      expect(restored.title).toBe(original.title)
      expect(sprintMemberships.get(original.id)).toBe(originalSprintId)
      expect(sprintMemberships.has("T-2")).toBe(false)
      expect(sprintMemberships.has("T-3")).toBe(false)
      expect(yield* fs.exists(ticketFile(root, path, "T-2"))).toBe(false)
      expect(yield* fs.exists(ticketFile(root, path, "T-3"))).toBe(false)
      expect(splitActivity()).toEqual([])
    }).pipe(Effect.provide(TestLayer))
)

it.effect(
  "failed split restores completed membership after moving its retained ticket",
  () =>
    Effect.gen(function* () {
      yield* resetFakes
      const tickets = yield* TicketCommands.TicketCommands
      const docs = yield* TicketDocs.TicketDocs
      const original = yield* seedOriginal
      const source = decodeGroupId("G-1")
      const destination = decodeGroupId("G-2")
      yield* putInSprint(original.id, source)
      sprintTicketOrders.set(source, [original.id])
      sprintTicketOrders.set(destination, [])
      completedSprints.add(source)
      afterSprintAssignment = (id, sprint) =>
        Effect.gen(function* () {
          const current = yield* docs.read("org", "p", id)
          const next = { ...current, sprint: sprint ?? undefined }
          yield* docs.write("org", "p", id, next)
          indexed.set(id, next)
        }).pipe(Effect.orDie)
      failSprintAssignmentAt = 2
      const outcome = yield* tickets
        .split(original.id, {
          results: [
            { ...result("Retained", "feat"), sprintId: destination },
            { ...result("New", "feat"), sprintId: destination }
          ]
        })
        .pipe(Effect.result)
      expect(outcome).toMatchObject({
        _tag: "Failure",
        failure: { _tag: "MarkdownError" }
      })
      const restored = yield* docs.read("org", "p", original.id)
      expect(restored.title).toBe(original.title)
      expect(restored.sprint).toBe(source)
      expect(indexed.get(original.id)?.sprint).toBe(source)
    }).pipe(Effect.provide(TestLayer))
)

it.effect("split rollback preserves concurrent sprint carryover", () =>
  Effect.gen(function* () {
    for (const retainedMoves of [false, true]) {
      yield* resetFakes
      const tickets = yield* TicketCommands.TicketCommands
      const docs = yield* TicketDocs.TicketDocs
      const original = yield* seedOriginal
      const originalIds = yield* docs.listIds("org", "p")
      const sourceSprint = decodeGroupId("G-1")
      const carryoverSprint = decodeGroupId("G-2")
      yield* putInSprint(original.id, sourceSprint)
      beforeSprintAssignment = docs
        .update(
          "org",
          "p",
          original.id,
          (current) => Effect.succeed({ ...current, sprint: carryoverSprint }),
          (next) =>
            Effect.sync(() => {
              sprintMemberships.set(original.id, carryoverSprint)
              indexed.set(original.id, next)
            })
        )
        .pipe(Effect.asVoid, Effect.orDie)
      failSprintAssignmentAt = 1
      const attempt = yield* tickets
        .split(original.id, {
          results: [
            {
              ...result("Retained", "feat"),
              sprintId: retainedMoves ? null : sourceSprint
            },
            { ...result("New", "feat"), sprintId: sourceSprint }
          ]
        })
        .pipe(Effect.result)
      expect(attempt._tag).toBe("Failure")
      const restored = yield* docs.read("org", "p", original.id)
      expect(restored.title).toBe(original.title)
      expect(restored.sprint).toBe(carryoverSprint)
      expect(indexed.get(original.id)?.sprint).toBe(carryoverSprint)
      expect(sprintMemberships.get(original.id)).toBe(carryoverSprint)
      expect(yield* docs.listIds("org", "p")).toEqual(originalIds)
    }
  }).pipe(Effect.provide(TestLayer))
)

const scopedAs = (role: "developer" | "client", userId: string) =>
  Effect.provideService(
    ProjectScope,
    projectScope(role === "client" ? "guest" : "member", role, {
      userId,
      orgSlug: "org",
      slug: "p",
      projectId: "p",
      organizationId: "org"
    })
  )

const seedClientTicket = Effect.gen(function* () {
  const tickets = yield* TicketCommands.TicketCommands
  const created = yield* tickets
    .create({ title: "Client request", type: TypeKey.make("feat") })
    .pipe(scopedAs("client", "client-1"))
  return yield* tickets.update(created.id, {
    status: decodeStatus("in_progress"),
    assignees: ["user-1"]
  })
})

it.effect(
  "split lets the new tickets copy the original's status and sprint",
  () =>
    Effect.gen(function* () {
      yield* resetFakes
      sprintAssignable = false
      const tickets = yield* TicketCommands.TicketCommands
      const original = yield* seedOriginal
      const sprintId = decodeGroupId("G-1")
      yield* putInSprint(original.id, sprintId)
      sprintTicketOrders.set(sprintId, [original.id])

      const outcome = yield* tickets
        .split(original.id, {
          results: [
            { ...result("Detail page layout", "feat", ["user-1"]), sprintId },
            { ...result("Sidebar API", "feat"), sprintId }
          ]
        })
        .pipe(scopedAs("developer", "user-2"))

      const [created] = outcome.created
      expect(created.status).toBe("in_progress")
      expect(sprintMemberships.get(created.id)).toBe(sprintId)
    }).pipe(Effect.provide(TestLayer))
)

it.effect(
  "split needs sprint:remove_ticket to take the original out of its sprint",
  () =>
    Effect.gen(function* () {
      yield* resetFakes
      const tickets = yield* TicketCommands.TicketCommands
      const original = yield* seedOriginal
      const sprintId = decodeGroupId("G-1")
      yield* putInSprint(original.id, sprintId)
      sprintTicketOrders.set(sprintId, [original.id])
      const developer = scopedAs("developer", "user-2")

      const removed = yield* Effect.flip(
        tickets
          .split(original.id, {
            results: [
              result("Detail page layout", "feat", ["user-1"]),
              result("Sidebar API", "feat")
            ]
          })
          .pipe(developer)
      )
      expect(removed._tag).toBe("Forbidden")
      expect(sprintAssignments).toEqual([])

      yield* tickets
        .split(original.id, {
          results: [
            { ...result("Detail page layout", "feat", ["user-1"]), sprintId },
            result("Sidebar API", "feat")
          ]
        })
        .pipe(developer)
      expect(sprintMemberships.get(original.id)).toBe(sprintId)
    }).pipe(Effect.provide(TestLayer))
)

it.effect(
  "split preserves completed membership when the retained result has no open sprint",
  () =>
    Effect.gen(function* () {
      for (const role of ["pm", "developer"] as const) {
        yield* resetFakes
        const tickets = yield* TicketCommands.TicketCommands
        const docs = yield* TicketDocs.TicketDocs
        const original = yield* seedOriginal
        const sprint = decodeGroupId("G-1")
        yield* putInSprint(original.id, sprint)
        sprintTicketOrders.set(sprint, [original.id])
        completedSprints.add(sprint)
        afterSprintAssignment = (id, sprintId) =>
          Effect.gen(function* () {
            const current = yield* docs.read("org", "p", id)
            const next = { ...current, sprint: sprintId ?? undefined }
            yield* docs.write("org", "p", id, next)
            indexed.set(id, next)
          }).pipe(Effect.orDie)
        yield* tickets
          .split(original.id, {
            results: [
              result("Retained", "feat", ["user-1"]),
              result("New", "feat")
            ]
          })
          .pipe(
            Effect.provideService(
              ProjectScope,
              projectScope("member", role, {
                userId: "user-2",
                orgSlug: "org",
                slug: "p",
                projectId: "p",
                organizationId: "org"
              })
            )
          )
        expect((yield* docs.read("org", "p", original.id)).sprint).toBe(sprint)
        expect(indexed.get(original.id)?.sprint).toBe(sprint)
      }
    }).pipe(Effect.provide(TestLayer))
)

it.effect("split requires removal permission to leave a completed sprint", () =>
  Effect.gen(function* () {
    yield* resetFakes
    const tickets = yield* TicketCommands.TicketCommands
    const original = yield* seedOriginal
    const source = decodeGroupId("G-1")
    const destination = decodeGroupId("G-2")
    yield* putInSprint(original.id, source)
    sprintTicketOrders.set(source, [original.id])
    sprintTicketOrders.set(destination, [])
    completedSprints.add(source)
    const error = yield* tickets
      .split(original.id, {
        results: [
          { ...result("Retained", "feat", ["user-1"]), sprintId: destination },
          result("New", "feat")
        ]
      })
      .pipe(scopedAs("developer", "user-2"), Effect.flip)
    expect(error._tag).toBe("Forbidden")
    expect(sprintAssignments).toEqual([])
  }).pipe(Effect.provide(TestLayer))
)

it.effect(
  "split keeps the original's branch and PR on the retained ticket",
  () =>
    Effect.gen(function* () {
      yield* resetFakes
      const tickets = yield* TicketCommands.TicketCommands
      const docs = yield* TicketDocs.TicketDocs
      const { ticket: original } = yield* seedClientTicket
      yield* docs.update("org", "p", original.id, (existing) =>
        Effect.succeed({
          ...existing,
          status: decodeStatus("todo"),
          assignees: [],
          branch: "feat/client",
          pr: 12
        })
      )

      const outcome = yield* tickets
        .split(original.id, {
          results: [
            {
              ...result("Client request", "feat"),
              status: decodeStatus("todo")
            },
            { ...result("Follow-up", "feat"), status: decodeStatus("todo") }
          ]
        })
        .pipe(scopedAs("client", "client-1"))

      const retained = yield* docs.read("org", "p", original.id)
      expect(retained).toMatchObject({ branch: "feat/client", pr: 12 })
      expect(retained.branchAutoLinkDisabled).toBeUndefined()
      const [created] = outcome.created
      expect(yield* docs.read("org", "p", created.id)).toMatchObject({
        branch: null,
        pr: null,
        branchAutoLinkDisabled: true
      })
    }).pipe(Effect.provide(TestLayer))
)
