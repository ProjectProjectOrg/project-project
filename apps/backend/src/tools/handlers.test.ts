import { describe, expect, it } from "@effect/vitest"
import * as Access from "@pp/core/access/Access"
import {
  generalSpace,
  orgDocAccess,
  personalSpace,
  projectDocAccess
} from "@pp/core/access/docAccess"
import { orgScope, projectScope, testUser } from "@pp/core/access/testing"
import * as TicketActivityFeed from "@pp/core/activity/TicketActivityFeed"
import * as TicketDescriptionHistory from "@pp/core/activity/TicketDescriptionHistory"
import * as AttachmentUploads from "@pp/core/attachments/AttachmentUploads"
import * as BetterAuth from "@pp/core/auth/BetterAuth"
import * as Comments from "@pp/core/comments/Comments"
import * as Docs from "@pp/core/docs/Docs"
import { type DocSpace, spaceRef } from "@pp/core/docs/docSpace"
import * as DocRooms from "@pp/core/docs/rooms/DocRooms"
import * as ProjectGitAutomation from "@pp/core/git/ProjectGitAutomation"
import * as TicketBranches from "@pp/core/git/TicketBranches"
import * as TicketGitSync from "@pp/core/git/TicketGitSync"
import * as GroupDocs from "@pp/core/groups/GroupDocs"
import * as Groups from "@pp/core/groups/Groups"
import * as Inbox from "@pp/core/inbox/Inbox"
import * as Library from "@pp/core/library/Library"
import * as ProjectDocs from "@pp/core/projects/ProjectDocs"
import * as ProjectMembers from "@pp/core/projects/ProjectMembers"
import * as Projects from "@pp/core/projects/Projects"
import * as ProjectStatuses from "@pp/core/projects/ProjectStatuses"
import * as OrgStorage from "@pp/core/storage/OrgStorage"
import * as TicketSubscriptions from "@pp/core/subscriptions/TicketSubscriptions"
import * as Tags from "@pp/core/tags/Tags"
import * as TicketCommands from "@pp/core/tickets/TicketCommands"
import * as TicketDocs from "@pp/core/tickets/TicketDocs"
import * as TicketIndex from "@pp/core/tickets/TicketIndex"
import * as TicketIndexMaintenance from "@pp/core/tickets/TicketIndexMaintenance"
import * as TicketMoves from "@pp/core/tickets/TicketMoves"
import type { TicketProject } from "@pp/core/tickets/ticketProject"
import * as TicketQueries from "@pp/core/tickets/TicketQueries"
import * as Users from "@pp/core/users/Users"
import {
  applyListEdit,
  formatTicketBlock,
  Library as LibrarySchema,
  Tools,
  ToolFailure,
  ProjectStatus,
  StatusSlug,
  CurrentUser,
  type Doc,
  DocId,
  GroupId,
  NotFound,
  type Role,
  TicketId,
  GroupColor,
  type GroupDetail,
  type TicketListQuery,
  OrgScope,
  ProjectScope,
  TypeKey,
  TicketArchiveConflict,
  TicketChanged,
  TicketDescriptionHistory as DescriptionHistory,
  TicketDescriptionRevisionContent
} from "@pp/shared"
import { makeTicket, makeTicketDetail } from "@pp/shared/tickets/testing"
import * as Context from "effect/Context"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Record from "effect/Record"
import * as Schema from "effect/Schema"

import { ToolHandlersLive } from "./handlers"
import { invokeTool, isToolName } from "./invokeTool"
import { ToolCaller } from "./ToolCaller"
import type { ToolServices } from "./toolDependencies"

const decodeProjectStatuses = Schema.decodeSync(Schema.Array(ProjectStatus))

const decodeUnknownLibrarySchemaSync = Schema.decodeUnknownSync(LibrarySchema)

type ToolResult = {
  content: ReadonlyArray<{ type: "text"; text: string }>
  isError?: boolean
}

type HandlerServices = ToolServices

type Registered = Map<string, (input: Schema.Json) => Effect.Effect<ToolResult>>

const parseJson = (text: string) => JSON.parse(text)

const decodeFailure = Schema.decodeUnknownSync(ToolFailure)

const toResult = (result: Readonly<{ isFailure: boolean; encoded: unknown }>) =>
  (result.isFailure
    ? {
        isError: true,
        content: [{ type: "text", text: decodeFailure(result.encoded).message }]
      }
    : {
        content: [
          { type: "text", text: JSON.stringify(result.encoded, null, 2) }
        ]
      }) satisfies ToolResult

const register = (runtime: Context.Context<HandlerServices>) => {
  const registered: Registered = new Map()
  for (const name of Object.keys(Tools.tools)) {
    if (!isToolName(name)) continue
    registered.set(name, (input) =>
      Effect.flatMap(Tools, (toolkit) => invokeTool(toolkit, name, input)).pipe(
        Effect.map(toResult),
        Effect.catchTag("ToolInputInvalid", (error) =>
          Effect.succeed<ToolResult>({
            isError: true,
            content: [
              { type: "text", text: `Validation error: ${error.message}` }
            ]
          })
        ),
        Effect.provide(ToolHandlersLive),
        Effect.provideService(
          ToolCaller,
          Option.some({ user: fakeUser, client: Option.none() })
        ),
        Effect.provide(runtime)
      )
    )
  }
  return registered
}

const decodeTicketId = Schema.decodeUnknownSync(TicketId)
const isoDate = (s: string) => DateTime.toDate(DateTime.makeUnsafe(s))

const fakeTicket = makeTicket({
  title: "first",
  type: TypeKey.make("feat"),
  createdBy: "u-1",
  createdAt: isoDate("2026-05-01T00:00:00.000Z"),
  updatedAt: isoDate("2026-05-10T00:00:00.000Z")
})

const capturedListLimits: Array<number | undefined> = []
const capturedListQueries: Array<TicketListQuery> = []

const TicketsStub = Layer.mergeAll(
  Layer.mock(TicketCommands.TicketCommands, {}),
  Layer.mock(TicketMoves.TicketMoves, {}),
  Layer.mock(TicketBranches.TicketBranches, {}),
  Layer.mock(TicketGitSync.TicketGitSync, {}),
  Layer.mock(TicketQueries.TicketQueries, {
    list: (query: TicketListQuery, limit?: number) => {
      capturedListLimits.push(limit)
      capturedListQueries.push(query)
      const all = Array.from({ length: 25 }, (_, i) => ({
        ticket: { ...fakeTicket, id: decodeTicketId(`T-${i + 1}`) },
        orderKey: `${i + 1}`.padStart(4, "0")
      }))
      const effective = limit ?? all.length
      return Effect.succeed({
        items: all.slice(0, effective),
        nextCursor: effective < all.length ? "cursor-next" : null
      })
    }
  })
)

const fakeUser = testUser("u-1")

const accessAs = (role: Role | null) =>
  Layer.succeed(Access.Access, {
    org: (orgSlug) =>
      Effect.map(CurrentUser, (current) =>
        orgScope("member", { orgSlug, userId: current.id })
      ),
    project: (orgSlug, slug) =>
      Effect.flatMap(CurrentUser, (current) =>
        role === null
          ? Effect.fail(new NotFound())
          : Effect.succeed(
              projectScope("member", role, {
                orgSlug,
                slug,
                userId: current.id,
                projectId: slug
              })
            )
      ),
    projectsInOrg: () => Effect.succeed([]),
    projectById: () => Effect.succeedNone,
    docSpaces: () => Effect.succeed([]),
    docSpace: () => Effect.fail(new NotFound()),
    doc: () => Effect.fail(new NotFound())
  })

const AccessStub = accessAs("pm")
const withFakeUser = <T>(fn: () => Effect.Effect<T>) => Effect.suspend(fn)

const ProjectsStub = Layer.mock(Projects.Projects, {})

const ticketIndexProject: TicketProject = {
  orgSlug: "acme",
  organizationId: "org-1",
  projectId: "project-1",
  slug: "demo"
}

const TicketIndexStub = Layer.mock(TicketIndex.TicketIndex, {
  projectFor: (_o, _s) => Effect.succeed(ticketIndexProject),
  syncFormerKeys: () => Effect.succeed([])
})

const TicketIndexMaintenanceStub = Layer.mock(
  TicketIndexMaintenance.TicketIndexMaintenance,
  {
    reconcileProject: (project: TicketProject, options?) =>
      Effect.succeed({
        project,
        drift: { missing: ["T-2"], orphaned: ["T-9"], stale: ["T-1"] },
        rebuilt: options?.force === true,
        indexed: 3,
        skipped: 1
      })
  }
)

const ProjectDocsStub = Layer.mock(ProjectDocs.ProjectDocs, {
  read: () =>
    Effect.succeed({
      slug: "demo",
      name: "Demo",
      icon: "folder",
      color: "#000000",
      createdAt: isoDate("2026-01-01T00:00:00Z"),
      github: null,
      githubRepos: [],
      estimation: "off",
      setup: {
        workflowReviewedAt: null,
        invitePeopleDismissedAt: null,
        connectGithubDismissedAt: null
      },
      links: [],
      body: ""
    })
})

const ProjectStatusesStub = Layer.mock(ProjectStatuses.ProjectStatuses, {
  list: () =>
    Effect.succeed(
      decodeProjectStatuses([
        {
          slug: "code_test",
          label: "Code Test",
          icon: "ShieldCheck",
          color: "#3b82f6",
          phase: "started",
          orderKey: "a0",
          description: "A PR is open and waiting for review",
          createdBy: "u-1",
          createdAt: "2026-05-01T00:00:00.000Z"
        },
        {
          slug: "done",
          label: "Done",
          icon: "CircleCheck",
          color: "#22c55e",
          phase: "finished",
          orderKey: "a1",
          description: null,
          createdBy: "u-1",
          createdAt: "2026-05-01T00:00:00.000Z"
        }
      ])
    )
})

const ProjectGitAutomationStub = Layer.mock(
  ProjectGitAutomation.ProjectGitAutomation,
  {
    get: () =>
      Effect.succeed({
        rules: {
          branch_linked: null,
          pr_draft_opened: StatusSlug.make("code_test"),
          pr_opened: StatusSlug.make("code_test"),
          pr_merged: StatusSlug.make("done"),
          pr_closed: null,
          branch_deleted: null
        },
        forwardOnly: true
      })
  }
)

const TestLayer = Layer.mergeAll(
  AccessStub,
  Layer.mock(TicketActivityFeed.TicketActivityFeed, {}),
  Layer.mock(TicketDescriptionHistory.TicketDescriptionHistory, {}),
  Layer.mock(TicketSubscriptions.TicketSubscriptions, {}),
  Layer.mock(Inbox.Inbox, {}),
  Layer.mock(AttachmentUploads.AttachmentUploads, {}),
  Layer.mock(OrgStorage.OrgStorage, {}),
  TicketsStub,
  ProjectsStub,
  Layer.mock(ProjectMembers.ProjectMembers, {}),
  Layer.mock(Comments.Comments, {}),
  Layer.mock(Docs.Docs, {}),
  Layer.mock(DocRooms.DocRooms, {}),
  Layer.mock(Groups.Groups, {}),
  Layer.mock(Tags.Tags, {}),
  Layer.mock(Users.Users, {}),
  Layer.mock(BetterAuth.BetterAuth, {}),
  ProjectDocsStub,
  Layer.mock(GroupDocs.GroupDocs, {}),
  Layer.mock(TicketDocs.TicketDocs, {}),
  TicketIndexStub,
  TicketIndexMaintenanceStub,
  ProjectStatusesStub,
  Layer.mock(Library.Library, {}),
  ProjectGitAutomationStub
)

const docsOrg = orgScope("member", { userId: "u-1" })
const docsProject = (slug: string, role: Role) =>
  projectDocAccess(
    projectScope("member", role, { userId: "u-1", slug, projectId: slug })
  )
const docHomes = {
  personal: Option.getOrThrow(orgDocAccess(docsOrg, personalSpace(docsOrg))),
  general: Option.getOrThrow(orgDocAccess(docsOrg, generalSpace(docsOrg))),
  demo: docsProject("demo", "pm"),
  readonly: docsProject("readonly", "client")
}
const docAt = new Map([
  ["personal", docHomes.personal],
  ["general0", docHomes.general],
  ["demo0000", docHomes.demo],
  ["readonly", docHomes.readonly]
])
const spaceName = (space: DocSpace) =>
  space.kind === "project" ? space.slug : space.kind

const docIn = (space: DocSpace, fields: Partial<Doc> = {}) =>
  ({
    id: DocId.make("newdoc00"),
    parentId: null,
    title: "Doc",
    updatedAt: null,
    pinned: false,
    space: spaceRef(space),
    canWrite: true,
    content: "",
    createdBy: null,
    createdAt: null,
    ...fields
  }) satisfies Doc

const docCalls: Array<unknown> = []

const DocsLayer = Layer.mergeAll(
  TestLayer,
  Layer.mock(Access.Access, {
    org: () => Effect.succeed(docsOrg),
    docSpaces: () => Effect.succeed(Object.values(docHomes)),
    docSpace: (_org, ref) =>
      Effect.fromOption(
        Option.fromUndefinedOr(
          Object.values(docHomes).find(
            ({ space }) =>
              spaceName(space) ===
              (ref.kind === "project" ? ref.projectSlug : ref.kind)
          )
        )
      ).pipe(Effect.mapError(() => new NotFound())),
    doc: (_org, id) =>
      Effect.fromOption(Option.fromUndefinedOr(docAt.get(id))).pipe(
        Effect.mapError(() => new NotFound())
      )
  }),
  Layer.mock(Docs.Docs, {
    list: (accesses) => {
      docCalls.push(accesses.map(({ space }) => spaceName(space)))
      return Effect.succeed({ docs: [] })
    },
    search: (accesses) => {
      docCalls.push(accesses.map(({ space }) => spaceName(space)))
      return Effect.succeed([])
    },
    get: ({ space }, id) => Effect.succeed(docIn(space, { id })),
    create: (space, input) => {
      docCalls.push(spaceName(space))
      return Effect.succeed(docIn(space, { title: input.title }))
    },
    rename: (space, id, { title }) =>
      Effect.succeed(docIn(space, { id, title })),
    move: (space, id, to) => {
      docCalls.push({
        from: spaceName(space),
        to: spaceName(to.space),
        parentId: to.parentId
      })
      return Effect.succeed(docIn(to.space, { id, parentId: to.parentId }))
    }
  })
)

type DocsInput = Readonly<Record<string, Schema.Json>>

const callDocs = (tool: string, input: DocsInput) =>
  Effect.gen(function* () {
    docCalls.length = 0
    const registered = register(yield* Effect.context<HandlerServices>())
    const result = yield* registered.get(tool)!({ orgSlug: "acme", ...input })
    return { failed: result.isError === true, text: result.content[0].text }
  }).pipe(Effect.provide(DocsLayer))

type TicketCreate = Parameters<
  TicketCommands.TicketCommands["Service"]["create"]
>[0]
type TicketUpdate = Parameters<
  TicketCommands.TicketCommands["Service"]["update"]
>[1]
type CapturedTicketWrites = { create?: TicketCreate; update?: TicketUpdate }
type EditedTicketState = CapturedTicketWrites & {
  currentBody: string
  concurrentBody?: string
}
type CapturedGroupTickets = {
  orgSlug?: string
  userId?: string
  slug?: string
  groupId?: string
  ticketIds?: ReadonlyArray<string>
}
type CapturedGroupWrites = {
  createInput?: Parameters<Groups.Groups["Service"]["create"]>[0]
  updateInput?: Parameters<Groups.Groups["Service"]["update"]>[1]
  completeInput?: Parameters<Groups.Groups["Service"]["complete"]>[1]
}

describe("MCP handlers → docs across spaces", () => {
  const everywhere = ["personal", "general", "demo", "readonly"]

  it.effect.each<Readonly<{ input: DocsInput; spaces: ReadonlyArray<string> }>>(
    [
      { input: {}, spaces: everywhere },
      { input: { space: "personal" }, spaces: ["personal"] },
      { input: { space: "general" }, spaces: ["general"] },
      { input: { space: "project" }, spaces: ["demo", "readonly"] },
      { input: { projectSlug: "demo" }, spaces: ["demo"] },
      { input: { space: "project", projectSlug: "demo" }, spaces: ["demo"] }
    ]
  )("lists and searches $spaces for $input", ({ input, spaces }) =>
    Effect.gen(function* () {
      yield* callDocs("list_docs", input)
      expect(docCalls).toEqual([spaces])
      yield* callDocs("search_docs", { ...input, q: "guide" })
      expect(docCalls).toEqual([spaces])
    })
  )

  it.effect("says a project that can't be seen isn't found", () =>
    Effect.gen(function* () {
      const result = yield* callDocs("list_docs", { projectSlug: "hidden" })
      expect(result).toEqual({ failed: true, text: "Not found." })
    })
  )

  it.effect.each<Readonly<{ input: DocsInput; space: string }>>([
    { input: { projectSlug: "demo" }, space: "demo" },
    { input: { space: "project", projectSlug: "demo" }, space: "demo" },
    { input: { space: "personal" }, space: "personal" },
    { input: { space: "general" }, space: "general" }
  ])("creates a doc in $space for $input", ({ input, space }) =>
    Effect.gen(function* () {
      yield* callDocs("create_doc", { ...input, title: "Guide" })
      expect(docCalls).toEqual([space])
    })
  )

  it.effect.each<Readonly<{ tool: string; input: DocsInput }>>([
    { tool: "create_doc", input: { title: "Guide" } },
    { tool: "create_doc", input: { title: "Guide", space: "project" } },
    { tool: "list_docs", input: { space: "general", projectSlug: "demo" } },
    { tool: "move_doc", input: { id: "personal", targetSpace: "project" } }
  ])("asks $tool for one clear place given $input", ({ tool, input }) =>
    Effect.gen(function* () {
      const result = yield* callDocs(tool, input)
      expect(result.failed).toBe(true)
      expect(result.text).toContain("Name one place for docs")
      expect(docCalls).toEqual([])
    })
  )

  it.effect.each<Readonly<{ input: DocsInput; failed: boolean }>>([
    { input: { id: "personal" }, failed: false },
    { input: { id: "demo0000", projectSlug: "demo" }, failed: false },
    { input: { id: "personal", projectSlug: "demo" }, failed: true },
    { input: { id: "elsewher" }, failed: true }
  ])("reads $input by id, and only from the project it names", (read) =>
    Effect.gen(function* () {
      const result = yield* callDocs("get_doc", read.input)
      expect(result.failed).toBe(read.failed)
    })
  )

  it.effect.each<Readonly<{ tool: string; input: DocsInput }>>([
    { tool: "create_doc", input: { projectSlug: "readonly", title: "Guide" } },
    { tool: "update_doc", input: { id: "readonly", title: "Guide" } },
    { tool: "move_doc", input: { id: "readonly", targetSpace: "general" } },
    {
      tool: "move_doc",
      input: { id: "general0", targetProjectSlug: "readonly" }
    }
  ])("refuses $tool where docs are read-only: $input", ({ tool, input }) =>
    Effect.gen(function* () {
      const result = yield* callDocs(tool, input)
      expect(result).toEqual({ failed: true, text: "Forbidden." })
      expect(docCalls).toEqual([])
    })
  )

  it.effect.each<Readonly<{ input: DocsInput; move: Schema.Json }>>([
    {
      input: { id: "personal", parentId: "guide000" },
      move: { from: "personal", to: "personal", parentId: "guide000" }
    },
    {
      input: { id: "personal", targetSpace: "general" },
      move: { from: "personal", to: "general", parentId: null }
    },
    {
      input: {
        id: "general0",
        targetProjectSlug: "demo",
        parentId: "guide000"
      },
      move: { from: "general", to: "demo", parentId: "guide000" }
    }
  ])("moves a doc from $move.from to $move.to", ({ input, move }) =>
    Effect.gen(function* () {
      yield* callDocs("move_doc", input)
      expect(docCalls).toEqual([move])
    })
  )

  it.effect("asks where to move a doc instead of moving it to the top", () =>
    Effect.gen(function* () {
      const result = yield* callDocs("move_doc", { id: "personal" })
      expect(result.text).toContain("Say where to move the doc")
      expect(docCalls).toEqual([])
    })
  )
})

describe("MCP handlers → update_doc", () => {
  it.effect("refuses edits that would make a doc too big", () =>
    Effect.gen(function* () {
      const runtime = yield* Effect.context<HandlerServices>()
      const result = yield* Effect.suspend(() =>
        withFakeUser(() =>
          register(runtime).get("update_doc")!({
            orgSlug: "acme",
            projectSlug: "demo",
            id: "demo0000",
            edits: [{ kind: "append", text: "One line too many." }]
          })
        )
      )

      expect(result.isError).toBe(true)
      expect(result.content[0].text).toContain("at most 5 MB")
    }).pipe(
      Effect.provide(
        Layer.merge(
          DocsLayer,
          Layer.mock(DocRooms.DocRooms, {
            edit: (_project, _id, change) =>
              Effect.asVoid(change(Effect.succeed("a".repeat(5 * 1024 * 1024))))
          })
        )
      )
    )
  )
})

describe("MCP handlers → list_tickets", () => {
  it.effect("threads the requested limit through to TicketQueries.list", () =>
    Effect.gen(function* () {
      capturedListLimits.length = 0
      capturedListQueries.length = 0
      const runtime = yield* Effect.context<HandlerServices>()
      const registered = register(runtime)
      const cb = registered.get("list_tickets")
      expect(cb).toBeDefined()
      const result = yield* Effect.suspend(() =>
        withFakeUser(() =>
          cb!({
            orgSlug: "acme",
            projectSlug: "demo",
            status: ["todo"],
            limit: 10
          })
        )
      )

      expect(result.isError).toBeUndefined()
      const text = result.content[0].text
      const payload = parseJson(text)
      expect(capturedListLimits).toEqual([10])
      expect(capturedListQueries[0].status).toEqual([StatusSlug.make("todo")])
      expect(payload.items).toHaveLength(10)
      expect(payload.items[0].id).toBe("T-1")
      expect(payload.nextCursor).toBe("cursor-next")
    }).pipe(Effect.provide(TestLayer))
  )

  it.effect("filters on custom type keys and on no type", () =>
    Effect.gen(function* () {
      capturedListQueries.length = 0
      const registered = register(yield* Effect.context<HandlerServices>())
      const result = yield* withFakeUser(() =>
        registered.get("list_tickets")!({
          orgSlug: "acme",
          projectSlug: "demo",
          type: ["customer-request", "none"],
          excludeType: ["epic"]
        })
      )

      expect(result.isError).toBeUndefined()
      expect(capturedListQueries[0]).toMatchObject({
        type: ["customer-request", "none"],
        excludeType: ["epic"]
      })
    }).pipe(Effect.provide(TestLayer))
  )
})

describe("MCP handlers → list_statuses", () => {
  const listStatuses = Effect.gen(function* () {
    const registered = register(yield* Effect.context<HandlerServices>())
    const result = yield* Effect.suspend(() =>
      withFakeUser(() =>
        registered.get("list_statuses")!({
          orgSlug: "acme",
          projectSlug: "demo"
        })
      )
    )
    expect(result.isError).toBeUndefined()
    return parseJson(result.content[0].text)
  })

  it.effect(
    "returns each status with its description and the git events that set it",
    () =>
      Effect.gen(function* () {
        expect(yield* listStatuses).toEqual({
          statuses: [
            expect.objectContaining({
              slug: "code_test",
              label: "Code Test",
              description: "A PR is open and waiting for review",
              setBy: ["pr_draft_opened", "pr_opened"]
            }),
            expect.objectContaining({
              slug: "done",
              description: null,
              setBy: ["pr_merged"]
            })
          ],
          automationForwardOnly: true
        })
      }).pipe(Effect.provide(TestLayer))
  )

  it.effect("leaves automation out for callers who can't read GitHub", () =>
    Effect.gen(function* () {
      const payload = yield* listStatuses
      expect(payload.automationForwardOnly).toBeUndefined()
      expect(payload.statuses).toEqual([
        expect.not.objectContaining({ setBy: expect.anything() }),
        expect.not.objectContaining({ setBy: expect.anything() })
      ])
      expect(payload.statuses[0].description).toBe(
        "A PR is open and waiting for review"
      )
    }).pipe(Effect.provide(Layer.merge(TestLayer, accessAs("client"))))
  )
})

const acceptanceCriteriaBlock = {
  key: "acceptance-criteria",
  name: "Acceptance criteria",
  icon: "ListChecks" as const,
  color: null,
  description: "What must be true for this to be done",
  sync: false,
  content: "## Acceptance criteria\n\n- [ ] {{Given ... when ... then ...}}",
  origin: "org" as const,
  shadows: null,
  hidden: false
}

const hiddenBlock = {
  ...acceptanceCriteriaBlock,
  key: "hidden-block",
  name: "Hidden block",
  hidden: true
}

const bugType = {
  key: "bug",
  name: "Bug",
  icon: "Bug" as const,
  color: null,
  description: "Something is broken",
  priority: "med" as const,
  tags: [],
  body: formatTicketBlock("acceptance-criteria", ""),
  origin: "org" as const,
  shadows: null,
  hidden: false
}

const hiddenType = {
  ...bugType,
  key: "hidden-type",
  name: "Hidden type",
  hidden: true
}

const fakeLibrary = Schema.decodeUnknownSync(LibrarySchema)({
  blocks: [acceptanceCriteriaBlock, hiddenBlock],
  types: [bugType, hiddenType],
  canEdit: true
})

const LibraryStub = Layer.mock(Library.Library, {
  projectLibrary: () => Effect.succeed(fakeLibrary)
})

describe("MCP handlers → list_blocks / list_types", () => {
  const LibraryTestLayer = Layer.mergeAll(TestLayer, LibraryStub)

  it.effect("list_blocks returns visible blocks with hints kept", () =>
    Effect.gen(function* () {
      const registered = register(yield* Effect.context<HandlerServices>())
      const cb = registered.get("list_blocks")!
      const result = yield* Effect.suspend(() =>
        withFakeUser(() => cb({ orgSlug: "acme", projectSlug: "demo" }))
      )

      expect(result.isError).toBeUndefined()
      const payload = parseJson(result.content[0].text)
      expect(payload).toHaveLength(1)
      expect(payload[0]).toMatchObject({
        key: "acceptance-criteria",
        origin: "org",
        sync: false
      })
      expect(payload[0].content).toContain("{{")
    }).pipe(Effect.provide(LibraryTestLayer))
  )

  it.effect(
    "list_types returns visible types, expanded with hints kept, and their defaults",
    () =>
      Effect.gen(function* () {
        const registered = register(yield* Effect.context<HandlerServices>())
        const cb = registered.get("list_types")!
        const result = yield* Effect.suspend(() =>
          withFakeUser(() => cb({ orgSlug: "acme", projectSlug: "demo" }))
        )

        expect(result.isError).toBeUndefined()
        expect(parseJson(result.content[0].text)).toEqual([
          {
            key: "bug",
            name: "Bug",
            description: "Something is broken",
            priority: "med",
            tags: [],
            body:
              '<block type="acceptance-criteria">\n\n' +
              "## Acceptance criteria\n\n" +
              "- [ ] {{Given ... when ... then ...}}\n\n" +
              "</block>"
          }
        ])
      }).pipe(Effect.provide(LibraryTestLayer))
  )
})

const bigBlock = (key: string) => ({
  ...acceptanceCriteriaBlock,
  key,
  name: key,
  content: `## ${key}\n\n${"x".repeat(15_000)}`
})

const BigLibraryStub = Layer.mock(Library.Library, {
  projectLibrary: () =>
    Effect.succeed(
      decodeUnknownLibrarySchemaSync({
        blocks: [bigBlock("a"), bigBlock("b")],
        types: [
          {
            ...bugType,
            body: [formatTicketBlock("a", ""), formatTicketBlock("b", "")].join(
              "\n\n"
            )
          }
        ],
        canEdit: true
      })
    )
})

describe("MCP handlers → list_types size", () => {
  it.effect("returns a type whose expansion exceeds the content cap", () =>
    Effect.gen(function* () {
      const registered = register(yield* Effect.context<HandlerServices>())
      const cb = registered.get("list_types")!
      const result = yield* Effect.suspend(() =>
        withFakeUser(() => cb({ orgSlug: "acme", projectSlug: "demo" }))
      )

      expect(result.isError).toBeUndefined()
      const payload = parseJson(result.content[0].text)
      expect(payload[0].body.length).toBeGreaterThan(30_000)
    }).pipe(Effect.provide(Layer.mergeAll(TestLayer, BigLibraryStub)))
  )
})

describe("MCP handlers → write tools", () => {
  const fakeTicketDetail = makeTicketDetail({
    ...fakeTicket,
    body: "## Steps\n- repro\n"
  })

  const captured: CapturedTicketWrites = {}
  const forgetWrites = () => {
    captured.create = undefined
    captured.update = undefined
  }

  const WriteTicketsStub = Layer.mergeAll(
    Layer.mock(TicketCommands.TicketCommands, {
      create: (input) => {
        captured.create = input
        return Effect.succeed({ ...fakeTicketDetail, ...input, parent: null })
      },
      update: (_id, input) => {
        captured.update = input
        return Effect.succeed({
          ticket: {
            ...fakeTicketDetail,
            tags:
              input.tags === undefined
                ? fakeTicketDetail.tags
                : applyListEdit(fakeTicketDetail.tags, input.tags),
            assignees:
              input.assignees === undefined
                ? fakeTicketDetail.assignees
                : applyListEdit(fakeTicketDetail.assignees, input.assignees)
          },
          orderKey: null
        })
      },
      archive: () =>
        Effect.fail(new TicketArchiveConflict({ kind: "already_archived" }))
    }),
    Layer.mock(TicketBranches.TicketBranches, {}),
    Layer.mock(TicketGitSync.TicketGitSync, {}),
    Layer.mock(TicketQueries.TicketQueries, {
      get: (_id) =>
        Effect.succeed({
          ...fakeTicketDetail,
          body: [
            "Some context.",
            formatTicketBlock(
              "acceptance-criteria",
              "## Acceptance criteria\n\n- [x] Done"
            ),
            formatTicketBlock(
              "definition-of-done",
              "## Definition of done\n\n- [ ] Reviewed",
              { sync: true }
            )
          ].join("\n\n")
        })
    })
  )

  const WriteTestLayer = Layer.mergeAll(
    TestLayer,
    WriteTicketsStub,
    LibraryStub
  )

  it.effect("get_ticket splits the resolved body into a blocks breakdown", () =>
    Effect.gen(function* () {
      const registered = register(yield* Effect.context<HandlerServices>())
      const cb = registered.get("get_ticket")!
      const result = yield* Effect.suspend(() =>
        withFakeUser(() =>
          cb({ orgSlug: "acme", projectSlug: "demo", id: "T-1" })
        )
      )

      expect(result.isError).toBeUndefined()
      const payload = parseJson(result.content[0].text)
      expect(payload.body).toContain("Some context.")
      expect(payload.blocks).toEqual([
        {
          type: "acceptance-criteria",
          sync: false,
          content: "## Acceptance criteria\n\n- [x] Done"
        },
        {
          type: "definition-of-done",
          sync: true,
          content: "## Definition of done\n\n- [ ] Reviewed"
        }
      ])
    }).pipe(Effect.provide(WriteTestLayer))
  )

  it.effect("update_ticket passes empty tags array through to clear list", () =>
    Effect.gen(function* () {
      forgetWrites()
      const registered = register(yield* Effect.context<HandlerServices>())
      const cb = registered.get("update_ticket")!
      yield* Effect.gen(function* () {
        const result = yield* withFakeUser(() =>
          cb({
            orgSlug: "acme",
            projectSlug: "demo",
            id: "T-1",
            tags: []
          })
        )

        expect(result.isError).toBeUndefined()
        const payload = parseJson(result.content[0].text)
        expect(payload.tags).toEqual([])
        expect(captured.update).toEqual({ tags: [] })
      })
    }).pipe(Effect.provide(WriteTestLayer))
  )

  it.effect(
    "create_ticket rejects malformed block markup with a line-specific reason",
    () =>
      Effect.gen(function* () {
        forgetWrites()
        const registered = register(yield* Effect.context<HandlerServices>())
        const cb = registered.get("create_ticket")!
        yield* Effect.gen(function* () {
          const result = yield* withFakeUser(() =>
            cb({
              orgSlug: "acme",
              projectSlug: "demo",
              title: "bad markup",
              body: '<block type="Not Kebab">\n\nstuff\n\n</block>'
            })
          )

          expect(result.isError).toBe(true)
          expect(result.content[0].text).toContain("line 1")
          expect(captured.create).toBeUndefined()
        })
      }).pipe(Effect.provide(WriteTestLayer))
  )

  it.effect(
    "create_ticket strips hints inside blocks before saving, leaving loose text alone",
    () =>
      Effect.gen(function* () {
        forgetWrites()
        const registered = register(yield* Effect.context<HandlerServices>())
        const cb = registered.get("create_ticket")!
        const body = [
          "Some loose context. {{keep me}}",
          formatTicketBlock(
            "acceptance-criteria",
            "## Acceptance criteria\n\n- [ ] {{Given ... when ... then ...}}"
          )
        ].join("\n\n")
        yield* Effect.gen(function* () {
          const result = yield* withFakeUser(() =>
            cb({
              orgSlug: "acme",
              projectSlug: "demo",
              title: "with a block",
              body
            })
          )

          expect(result.isError).toBeUndefined()
          expect(captured.create?.body).toContain(
            "Some loose context. {{keep me}}"
          )
          expect(captured.create?.body).toContain("## Acceptance criteria")
          expect(captured.create?.body).not.toContain("{{Given")
        })
      }).pipe(Effect.provide(WriteTestLayer))
  )

  it.effect("create_ticket keeps text that only looks like a hint", () =>
    Effect.gen(function* () {
      forgetWrites()
      const registered = register(yield* Effect.context<HandlerServices>())
      const cb = registered.get("create_ticket")!
      const body = [
        formatTicketBlock(
          "acceptance-criteria",
          "## Acceptance criteria\n\n- [ ] NPM_TOKEN: ${{ secrets.NPM_TOKEN }}\n- [ ] Hi {{ user.firstName }}"
        ),
        formatTicketBlock("unknown-block", "## Notes\n\n{{kept}}")
      ].join("\n\n")
      yield* Effect.gen(function* () {
        const result = yield* withFakeUser(() =>
          cb({
            orgSlug: "acme",
            projectSlug: "demo",
            title: "look-alike hints",
            body
          })
        )

        expect(result.isError).toBeUndefined()
        expect(captured.create?.body).toBe(body)
      })
    }).pipe(Effect.provide(WriteTestLayer))
  )

  it.effect("update_ticket strips hints inside blocks before saving", () =>
    Effect.gen(function* () {
      forgetWrites()
      const registered = register(yield* Effect.context<HandlerServices>())
      const cb = registered.get("update_ticket")!
      const body = formatTicketBlock(
        "acceptance-criteria",
        "## Acceptance criteria\n\n- [ ] {{Given ... when ... then ...}}"
      )
      yield* Effect.gen(function* () {
        const result = yield* withFakeUser(() =>
          cb({
            orgSlug: "acme",
            projectSlug: "demo",
            id: "T-1",
            body
          })
        )

        expect(result.isError).toBeUndefined()
        expect(captured.update?.body).toContain("## Acceptance criteria")
        expect(captured.update?.body).not.toContain("{{Given")
      })
    }).pipe(Effect.provide(WriteTestLayer))
  )

  it.effect("archive_ticket reports an already archived ticket", () =>
    Effect.gen(function* () {
      const registered = register(yield* Effect.context<HandlerServices>())
      yield* Effect.gen(function* () {
        const result = yield* withFakeUser(() =>
          registered.get("archive_ticket")!({
            orgSlug: "acme",
            projectSlug: "demo",
            id: "T-2"
          })
        )
        expect(result.isError).toBe(true)
        expect(result.content[0].text).toContain(
          "The ticket is already archived."
        )
      })
    }).pipe(Effect.provide(WriteTestLayer))
  )

  const ForbiddenLayer = Layer.mergeAll(
    TestLayer,
    accessAs("developer"),
    WriteTicketsStub
  )
  it.effect(
    "rebuild_ticket_index force rebuilds and returns the detected drift",
    () =>
      Effect.gen(function* () {
        const registered = register(yield* Effect.context<HandlerServices>())
        const cb = registered.get("rebuild_ticket_index")!
        yield* Effect.gen(function* () {
          const result = yield* withFakeUser(() =>
            cb({ orgSlug: "acme", projectSlug: "demo" })
          )

          expect(result.isError).toBeUndefined()
          const payload = parseJson(result.content[0].text)
          expect(payload).toEqual({
            orgSlug: "acme",
            projectSlug: "demo",
            rebuilt: true,
            indexed: 3,
            skipped: 1,
            drift: { missing: ["T-2"], orphaned: ["T-9"], stale: ["T-1"] }
          })
        })
      }).pipe(Effect.provide(WriteTestLayer))
  )

  it.effect(
    "rebuild_ticket_index surfaces Forbidden when the caller lacks the role",
    () =>
      Effect.gen(function* () {
        const registered = register(yield* Effect.context<HandlerServices>())
        const cb = registered.get("rebuild_ticket_index")!
        yield* Effect.gen(function* () {
          const result = yield* withFakeUser(() =>
            cb({ orgSlug: "acme", projectSlug: "demo" })
          )

          expect(result.isError).toBe(true)
          expect(result.content[0].text.toLowerCase()).toContain("forbidden")
        })
      }).pipe(Effect.provide(ForbiddenLayer))
  )
})

describe("MCP handlers → ticket types and edits", () => {
  const state: EditedTicketState = { currentBody: "" }

  const EditTicketsStub = Layer.mergeAll(
    Layer.mock(TicketCommands.TicketCommands, {
      create: (input) => {
        state.create = input
        return Effect.succeed(
          makeTicketDetail({
            ...fakeTicket,
            title: input.title,
            body: input.body ?? ""
          })
        )
      },
      update: (_id, input, _sort, expected) => {
        state.update = input
        if (
          expected?.body !== undefined &&
          state.currentBody !== expected.body
        ) {
          return Effect.fail(new TicketChanged({ kind: "body_changed" }))
        }
        return Effect.succeed({
          ticket: makeTicketDetail({
            ...fakeTicket,
            body: input.body ?? state.currentBody
          }),
          orderKey: null
        })
      }
    }),
    Layer.mock(TicketBranches.TicketBranches, {}),
    Layer.mock(TicketGitSync.TicketGitSync, {}),
    Layer.mock(TicketQueries.TicketQueries, {
      get: (_id) => {
        const body = state.currentBody
        if (state.concurrentBody !== undefined) {
          state.currentBody = state.concurrentBody
        }
        return Effect.succeed(
          makeTicketDetail({
            ...fakeTicket,
            body
          })
        )
      }
    })
  )

  const EditTestLayer = Layer.mergeAll(TestLayer, EditTicketsStub, LibraryStub)

  const updateWith = (
    currentBody: string,
    input: Record<string, unknown>,
    concurrentBody?: string
  ) =>
    Effect.gen(function* () {
      state.currentBody = currentBody
      state.concurrentBody = concurrentBody
      state.update = undefined
      const registered = register(yield* Effect.context<HandlerServices>())
      return yield* withFakeUser(() =>
        registered.get("update_ticket")!({
          orgSlug: "acme",
          projectSlug: "demo",
          id: "T-1",
          ...input
        })
      )
    })

  const createWith = (input: Record<string, unknown>) =>
    Effect.gen(function* () {
      state.create = undefined
      const registered = register(yield* Effect.context<HandlerServices>())
      return yield* withFakeUser(() =>
        registered.get("create_ticket")!({
          orgSlug: "acme",
          projectSlug: "demo",
          title: "A typed ticket",
          ...input
        })
      )
    })

  it.effect("creates with a custom type key and with no type", () =>
    Effect.gen(function* () {
      const custom = yield* createWith({ type: "customer-request" })
      expect(custom.isError).toBeUndefined()
      expect(state.create).toEqual({
        title: "A typed ticket",
        type: TypeKey.make("customer-request")
      })

      const untyped = yield* createWith({ type: null })
      expect(untyped.isError).toBeUndefined()
      expect(state.create).toEqual({ title: "A typed ticket", type: null })
    }).pipe(Effect.provide(EditTestLayer))
  )

  it.effect("changes the type, or clears it, without touching the body", () =>
    Effect.gen(function* () {
      yield* updateWith("Some context.", { type: "customer-request" })
      expect(state.update).toEqual({
        type: TypeKey.make("customer-request")
      })

      yield* updateWith("Some context.", { type: null })
      expect(state.update).toEqual({ type: null })
    }).pipe(Effect.provide(EditTestLayer))
  )

  it.effect("rejects the removed template parameter, naming type", () =>
    Effect.gen(function* () {
      const created = yield* createWith({ template: "bug" })
      const updated = yield* updateWith("", { template: null })

      for (const result of [created, updated]) {
        expect(result.isError).toBe(true)
        expect(result.content[0].text).toContain(
          "Validation error: `template` was removed. Pass `type` with a " +
            "key from `list_types` instead"
        )
      }
      expect(state.create).toBeUndefined()
      expect(state.update).toBeUndefined()
    }).pipe(Effect.provide(EditTestLayer))
  )

  it.effect("ticks one criterion with an edit, sending only the change", () =>
    Effect.gen(function* () {
      const result = yield* updateWith("Intro.\n\n- [ ] Ship it", {
        edits: [
          {
            kind: "replace",
            oldText: "- [ ] Ship it",
            newText: "- [x] Ship it"
          }
        ]
      })

      expect(result.isError).toBeUndefined()
      expect(state.update).toEqual({ body: "Intro.\n\n- [x] Ship it" })
    }).pipe(Effect.provide(EditTestLayer))
  )

  it.effect("appends attachment markdown to the description", () =>
    Effect.gen(function* () {
      yield* updateWith("Intro.", {
        edits: [{ kind: "append", text: "![shot.png](/api/attachments/o/1)" }]
      })

      expect(state.update).toEqual({
        body: "Intro.\n\n![shot.png](/api/attachments/o/1)"
      })
    }).pipe(Effect.provide(EditTestLayer))
  )

  it.effect("saves nothing when one edit in the list fails", () =>
    Effect.gen(function* () {
      const result = yield* updateWith("- [ ] a\n- [ ] b", {
        edits: [
          { kind: "append", text: "More." },
          { kind: "replace", oldText: "- [ ]", newText: "- [x]" }
        ]
      })

      expect(result.isError).toBe(true)
      expect(result.content[0].text).toBe(
        "edits[1] failed: oldText appears 2 times; include more surrounding " +
          "text so it matches once, or set replaceAll. Nothing was saved."
      )
      expect(state.update).toBeUndefined()
    }).pipe(Effect.provide(EditTestLayer))
  )

  it.effect("rejects edits combined with a body", () =>
    Effect.gen(function* () {
      const result = yield* updateWith("Intro.", {
        body: "Rewrite",
        edits: [{ kind: "append", text: "More." }]
      })

      expect(result.isError).toBe(true)
      expect(result.content[0].text).toContain("can't be combined with body")
      expect(state.update).toBeUndefined()
    }).pipe(Effect.provide(EditTestLayer))
  )

  it.effect("reapplies edits on top of a description changed mid-update", () =>
    Effect.gen(function* () {
      const result = yield* updateWith(
        "- [ ] a",
        { edits: [{ kind: "append", text: "More." }] },
        "- [ ] a\n- [ ] b"
      )

      expect(result.isError).toBeUndefined()
      expect(state.update).toEqual({ body: "- [ ] a\n- [ ] b\n\nMore." })
    }).pipe(Effect.provide(EditTestLayer))
  )

  it.effect(
    "passes expectedUpdatedAt through as the update's expectation",
    () => {
      let seen: unknown
      const ExpectingTicketsStub = Layer.mergeAll(
        Layer.mock(TicketCommands.TicketCommands, {
          update: (_id, input, _sort, expected) => {
            seen = expected
            return Effect.succeed({
              ticket: makeTicketDetail({
                ...fakeTicket,
                body: input.body ?? ""
              }),
              orderKey: null
            })
          }
        }),
        Layer.mock(TicketBranches.TicketBranches, {}),
        Layer.mock(TicketGitSync.TicketGitSync, {}),
        Layer.mock(TicketQueries.TicketQueries, {})
      )
      return Effect.gen(function* () {
        yield* updateWith("", {
          body: "Rewrite",
          expectedUpdatedAt: "2026-05-10T00:00:00.000Z"
        })

        expect(seen).toEqual({
          body: undefined,
          updatedAt: isoDate("2026-05-10T00:00:00.000Z")
        })
      }).pipe(
        Effect.provide(
          Layer.mergeAll(TestLayer, ExpectingTicketsStub, LibraryStub)
        )
      )
    }
  )
})

const groupToolsLayer = (groupsLayer: Layer.Layer<Groups.Groups>) =>
  Layer.mergeAll(
    TestLayer,
    Layer.mergeAll(
      Layer.mock(TicketCommands.TicketCommands, {}),
      Layer.mock(TicketMoves.TicketMoves, {}),
      Layer.mock(TicketBranches.TicketBranches, {}),
      Layer.mock(TicketGitSync.TicketGitSync, {}),
      Layer.mock(TicketQueries.TicketQueries, {})
    ),
    groupsLayer
  )

const registerAndCall = (
  name: string,
  runtime: Context.Context<HandlerServices>,
  input: Schema.Json
) => {
  const registered = register(runtime)
  return {
    call: () => withFakeUser(() => registered.get(name)!(input))
  }
}

describe("MCP handlers → add_tickets_to_group", () => {
  const decodeGroupId = Schema.decodeUnknownSync(GroupId)

  const makeGroupsStub = () => {
    const captured: CapturedGroupTickets = {}
    const stub = Layer.mock(Groups.Groups, {
      addTickets: (groupId: string, ticketIds: ReadonlyArray<string>) =>
        Effect.flatMap(ProjectScope, (scope) => {
          captured.orgSlug = scope.orgSlug
          captured.userId = scope.userId
          captured.slug = scope.slug
          captured.groupId = groupId
          captured.ticketIds = ticketIds
          return Effect.succeed({
            target: {
              id: decodeGroupId(groupId),
              name: "Sprint 1",
              kind: "sprint" as const,
              tickets: ticketIds.map((id) => decodeTicketId(id)),
              color: GroupColor.make("#3366ff"),
              startsAt: null,
              endsAt: null,
              completedAt: null,
              createdBy: "u-1",
              createdAt: isoDate("2026-04-01T00:00:00.000Z"),
              updatedAt: isoDate("2026-05-13T00:00:00.000Z"),
              body: "# Sprint 1\n"
            },
            evicted: []
          })
        })
    })
    return { stub, captured }
  }

  const { stub: addTicketsStub, captured: addTicketsCaptured } =
    makeGroupsStub()
  it.effect("delegates to groups.addTickets with the supplied path + ids", () =>
    Effect.gen(function* () {
      const { call } = registerAndCall(
        "add_tickets_to_group",
        yield* Effect.context<HandlerServices>(),
        {
          orgSlug: "acme",
          projectSlug: "demo",
          groupId: "G-1",
          ticketIds: ["T-2", "T-2", "T-3"]
        }
      )
      const result = yield* Effect.suspend(() => call())

      expect(result.isError).toBeUndefined()
      expect(addTicketsCaptured.orgSlug).toBe("acme")
      expect(addTicketsCaptured.slug).toBe("demo")
      expect(addTicketsCaptured.groupId).toBe("G-1")
      expect(addTicketsCaptured.userId).toBe("u-1")
      // Handler forwards the raw payload — the service is responsible for
      // dedup, merge, and write atomicity. Those are tested at the service
      // layer (see Layers/Groups-addTickets.test.ts).
      expect(addTicketsCaptured.ticketIds).toEqual(["T-2", "T-2", "T-3"])
    }).pipe(Effect.provide(groupToolsLayer(addTicketsStub)))
  )
})

describe("MCP handlers → sprint writes", () => {
  const decodeGroupId = Schema.decodeUnknownSync(GroupId)

  const baseGroup = (
    overrides: Readonly<{ id?: string; kind?: GroupDetail["kind"] }> = {}
  ) => ({
    id: decodeGroupId(overrides.id ?? "G-1"),
    name: "Sprint 1",
    kind: overrides.kind ?? "sprint",
    tickets: [],
    color: GroupColor.make("#3366ff"),
    startsAt: null,
    endsAt: null,
    completedAt: null,
    createdBy: "u-1",
    createdAt: isoDate("2026-04-01T00:00:00.000Z"),
    updatedAt: isoDate("2026-05-12T00:00:00.000Z"),
    body: "# Sprint 1\n"
  })

  const makeGroupsStub = (options: { kind?: GroupDetail["kind"] } = {}) => {
    const captured: CapturedGroupWrites = {}
    const stub = Layer.mock(Groups.Groups, {
      get: (id) => Effect.succeed(baseGroup({ id, kind: options.kind })),
      create: (input) => {
        captured.createInput = input
        return Effect.succeed({
          id: decodeGroupId("G-9"),
          name: input.name,
          kind: input.kind ?? "sprint",
          tickets: input.tickets ?? [],
          color: input.color ?? GroupColor.make("#3366ff"),
          startsAt: input.startsAt ?? null,
          endsAt: input.endsAt ?? null,
          completedAt: null,
          createdBy: "u-1",
          createdAt: isoDate("2026-05-13T00:00:00.000Z"),
          updatedAt: isoDate("2026-05-13T00:00:00.000Z")
        })
      },
      update: (id, input) => {
        captured.updateInput = input
        return Effect.succeed({
          ...baseGroup({ id, kind: options.kind }),
          ...input
        })
      },
      complete: (id, input) => {
        captured.completeInput = input
        return Effect.succeed({
          target: {
            ...baseGroup({ id, kind: options.kind }),
            completedAt: isoDate("2026-05-13T00:00:00.000Z")
          },
          carried: []
        })
      }
    })
    return { stub, captured }
  }

  const createSprint = makeGroupsStub()
  it.effect(
    "create_sprint forces kind: 'sprint' regardless of agent input",
    () =>
      Effect.gen(function* () {
        const { call } = registerAndCall(
          "create_sprint",
          yield* Effect.context<HandlerServices>(),
          {
            orgSlug: "acme",
            projectSlug: "demo",
            name: "Sprint 5"
          }
        )
        const result = yield* Effect.suspend(() => call())

        expect(result.isError).toBeUndefined()
        expect(createSprint.captured.createInput?.kind).toBe("sprint")
        expect(createSprint.captured.createInput?.name).toBe("Sprint 5")
      }).pipe(Effect.provide(groupToolsLayer(createSprint.stub)))
  )

  const nonSprintUpdate = makeGroupsStub({ kind: "epic" })
  it.effect("update_sprint rejects non-sprint groups with Validation", () =>
    Effect.gen(function* () {
      const { call } = registerAndCall(
        "update_sprint",
        yield* Effect.context<HandlerServices>(),
        {
          orgSlug: "acme",
          projectSlug: "demo",
          id: "G-1",
          name: "should fail"
        }
      )
      const result = yield* Effect.suspend(() => call())

      expect(result.isError).toBe(true)
      expect(result.content[0].text.toLowerCase()).toContain("not_a_sprint")
      expect(nonSprintUpdate.captured.updateInput).toBeUndefined()
    }).pipe(Effect.provide(groupToolsLayer(nonSprintUpdate.stub)))
  )

  const nonSprintComplete = makeGroupsStub({ kind: "milestone" })
  it.effect("complete_sprint rejects non-sprint groups with Validation", () =>
    Effect.gen(function* () {
      const { call } = registerAndCall(
        "complete_sprint",
        yield* Effect.context<HandlerServices>(),
        {
          orgSlug: "acme",
          projectSlug: "demo",
          id: "G-1",
          destination: { kind: "backlog" }
        }
      )
      const result = yield* Effect.suspend(() => call())

      expect(result.isError).toBe(true)
      expect(result.content[0].text.toLowerCase()).toContain("not_a_sprint")
      expect(nonSprintComplete.captured.completeInput).toBeUndefined()
    }).pipe(Effect.provide(groupToolsLayer(nonSprintComplete.stub)))
  )
})

describe("MCP ticket discovery and history", () => {
  const input = { orgSlug: "acme", projectSlug: "demo", id: "T-1" }

  const invalidQueries: ReadonlyArray<Readonly<Record<string, Schema.Json>>> = [
    {},
    { q: "" },
    { q: "retry", limit: 0 },
    { q: "retry", limit: 51 },
    { q: "retry", limit: 1.5 },
    { q: "retry", limit: "7" }
  ]
  it.effect.each(invalidQueries)(
    "rejects invalid search input %j before querying",
    (query) =>
      Effect.gen(function* () {
        const registered = register(yield* Effect.context<HandlerServices>())
        const result = yield* registered.get("search_tickets")!({
          orgSlug: "acme",
          projectSlug: "demo",
          ...query
        })
        expect(result.isError).toBe(true)
        expect(result.content[0].text).toContain("Validation error:")
      }).pipe(Effect.provide(TestLayer))
  )

  it.effect.each([
    "search_tickets",
    "list_comments",
    "list_ticket_activity",
    "list_ticket_description_history",
    "get_ticket_description_revision"
  ])("%s hides inaccessible projects before reading their content", (name) =>
    Effect.gen(function* () {
      const registered = register(yield* Effect.context<HandlerServices>())
      const result = yield* registered.get(name)!({
        ...input,
        q: "retry",
        revisionId: "rev-1"
      })
      expect(result.isError).toBe(true)
      expect(result.content[0].text).toBe("Not found.")
    }).pipe(Effect.provide(Layer.mergeAll(TestLayer, accessAs(null))))
  )
})

const fromHash = "a".repeat(64)
const toHash = "b".repeat(64)
const revision = {
  id: "rev-1",
  occurredAt: "2026-03-01T10:05:00.000Z",
  actor: {
    kind: "user",
    user: {
      id: "u-1",
      name: "Ada",
      email: "ada@example.com",
      username: null,
      image: null
    }
  },
  fromHash,
  toHash
}
const content = Schema.decodeUnknownSync(TicketDescriptionRevisionContent)({
  ...revision,
  fromBody: "First draft.",
  toBody: "Second draft."
})
const history = Schema.decodeUnknownSync(DescriptionHistory)({
  items: [{ ...revision, available: true }]
})

const HistoryStub = Layer.mock(
  TicketDescriptionHistory.TicketDescriptionHistory,
  {
    list: (ticketId) =>
      Effect.gen(function* () {
        expect(ticketId).toBe("T-1")
        expect((yield* ProjectScope).slug).toBe("demo")
        return history
      }),
    getRevision: (ticketId, revisionId) =>
      ticketId === "T-1" && revisionId === "rev-1"
        ? Effect.succeed(content)
        : Effect.fail(new NotFound())
  }
)

const callHistoryTool = (
  name: string,
  args: Readonly<Record<string, Schema.Json>>
) =>
  Effect.gen(function* () {
    const registered = register(yield* Effect.context<HandlerServices>())
    return yield* registered.get(name)!({
      orgSlug: "acme",
      projectSlug: "demo",
      id: "T-1",
      ...args
    })
  })

describe("MCP handlers → ticket description history", () => {
  it.effect("lists the ticket's description revisions", () =>
    Effect.gen(function* () {
      const result = yield* callHistoryTool(
        "list_ticket_description_history",
        {}
      )
      expect(parseJson(result.content[0].text)).toEqual({
        items: [{ ...revision, available: true }]
      })
    }).pipe(Effect.provide(Layer.mergeAll(TestLayer, HistoryStub)))
  )

  it.effect("reads one revision's description before and after", () =>
    Effect.gen(function* () {
      const result = yield* callHistoryTool("get_ticket_description_revision", {
        revisionId: "rev-1"
      })
      expect(parseJson(result.content[0].text)).toEqual({
        ...revision,
        fromBody: "First draft.",
        toBody: "Second draft."
      })
    }).pipe(Effect.provide(Layer.mergeAll(TestLayer, HistoryStub)))
  )

  it.effect("reports a revision it can't show as not found", () =>
    Effect.gen(function* () {
      const result = yield* callHistoryTool("get_ticket_description_revision", {
        revisionId: "rev-2"
      })
      expect(result.isError).toBe(true)
      expect(result.content[0].text).toBe("Not found.")
    }).pipe(Effect.provide(Layer.mergeAll(TestLayer, HistoryStub)))
  )
})

describe("MCP handlers → inbox", () => {
  const InboxStub = Layer.mock(Inbox.Inbox, {
    list: (options) =>
      Effect.gen(function* () {
        expect((yield* OrgScope).orgSlug).toBe("acme")
        expect(options).toEqual({ state: "unread", limit: 50 })
        return []
      }),
    count: () => Effect.succeed(3),
    markRead: (id, revision) =>
      Effect.succeed({
        id,
        revision,
        state: "cleared" as const,
        clearedBy: "read" as const
      })
  })

  it.effect("lists the org's inbox with the unread count and when", () =>
    Effect.gen(function* () {
      const registered = register(yield* Effect.context<HandlerServices>())
      const result = yield* registered.get("list_inbox")!({
        orgSlug: "acme",
        state: "unread"
      })
      expect(result.isError).toBeUndefined()
      const listed = parseJson(result.content[0].text)
      expect(listed).toMatchObject({ unread: 3, items: [], nextCursor: null })
      expect(listed).toHaveProperty("listedAt", expect.any(String))
    }).pipe(Effect.provide(Layer.mergeAll(TestLayer, InboxStub)))
  )

  it.effect("reads only the revision the agent saw", () =>
    Effect.gen(function* () {
      const registered = register(yield* Effect.context<HandlerServices>())
      const result = yield* registered.get("read_inbox_entry")!({
        orgSlug: "acme",
        id: "entry-1",
        revision: 2
      })
      expect(result.isError).toBeUndefined()
      expect(parseJson(result.content[0].text)).toEqual({
        id: "entry-1",
        revision: 2,
        state: "cleared",
        clearedBy: "read"
      })
    }).pipe(Effect.provide(Layer.mergeAll(TestLayer, InboxStub)))
  )
})
