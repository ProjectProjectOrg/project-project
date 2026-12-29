import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import * as BunServices from "@effect/platform-bun/BunServices"
import { it } from "@effect/vitest"
import {
  ActivityActor,
  TicketId,
  TicketStatus,
  type Estimate,
  TypeKey,
  TicketRank
} from "@pp/shared"
import * as ConfigProvider from "effect/ConfigProvider"
import * as DateTime from "effect/DateTime"
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as Schema from "effect/Schema"
import { describe, expect } from "vitest"

import {
  passthroughTicketActivity,
  recordingTicketActivity,
  type RecordedActivity
} from "../activity/testing"
import * as TicketActivity from "../activity/TicketActivity"
import * as KeyedLock from "../locks/KeyedLock"
import * as Markdown from "../markdown/Markdown"
import { FinishedStatuses } from "../projects/FinishedStatuses"
import {
  FakeTicketPublishing,
  makeFakeTicketIndex,
  makeRecordingAttachments,
  makeRecordingFigmaLinks
} from "./testing"
import * as TicketDocs from "./TicketDocs"

const project = {
  orgSlug: "acme",
  organizationId: "acme",
  projectId: "acme-project",
  slug: "project"
}

const testLayer = (
  activity: Layer.Layer<TicketActivity.TicketActivity> = passthroughTicketActivity,
  publishing = FakeTicketPublishing
) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const tmpRoot = yield* fs.makeTempDirectoryScoped({
        prefix: "projectproject-ticket-docs-"
      })
      return TicketDocs.layer.pipe(
        Layer.provide(
          Layer.mergeAll(KeyedLock.layer, FinishedStatuses.baseline)
        ),
        Layer.provide(activity),
        Layer.provide(publishing),
        Layer.provideMerge(
          Markdown.layer.pipe(
            Layer.provideMerge(
              ConfigProvider.layer(
                ConfigProvider.fromUnknown({ PROJECTS_DIR: tmpRoot })
              )
            )
          )
        )
      )
    })
  ).pipe(Layer.provideMerge(Layer.merge(BunServices.layer, BunCrypto.layer)))

const TestLayer = testLayer()

const ticketId = Schema.decodeUnknownSync(TicketId)
const ticketStatus = Schema.decodeUnknownSync(TicketStatus)

const ticketDocument = (id: string, branchAutoLinkDisabled?: boolean) =>
  ({
    id: ticketId(id),
    title: "Persist branch matching preference",
    status: ticketStatus("todo"),
    type: TypeKey.make("chore"),
    priority: "med",
    rank: TicketRank.make("a0"),
    tags: [],
    branch: "chore/branch-matching",
    branchAutoLinkDisabled,
    pr: null,
    prState: null,
    lastTransitionedPr: null,
    assignees: [],
    archivedAt: null,
    createdBy: "user-1",
    createdAt: DateTime.toDate(DateTime.makeUnsafe("2026-09-07T10:00:00Z")),
    updatedBy: "user-1",
    updatedAt: DateTime.toDate(DateTime.makeUnsafe("2026-09-07T10:00:00Z")),
    commentsRegion: "",
    body: "# Branch matching\n"
  }) satisfies TicketDocs.TicketDocument

describe("TicketDocs branch matching persistence", () => {
  it.effect("round-trips branchAutoLinkDisabled=true through markdown", () =>
    Effect.gen(function* () {
      const docs = yield* TicketDocs.TicketDocs
      yield* docs.create(project, ticketDocument("T-1", true))

      const document = yield* docs.read("acme", "project", "T-1")
      const raw = yield* docs.readRaw("acme", "project", "T-1")

      expect(document.branchAutoLinkDisabled).toBe(true)
      expect(raw.content).toContain("branchAutoLinkDisabled: true")
    }).pipe(Effect.provide(TestLayer))
  )

  it.effect("omits branchAutoLinkDisabled after writing false", () =>
    Effect.gen(function* () {
      const docs = yield* TicketDocs.TicketDocs
      yield* docs.create(project, ticketDocument("T-2", true))
      yield* docs.restore(project, ticketDocument("T-2", false))

      const document = yield* docs.read("acme", "project", "T-2")
      const raw = yield* docs.readRaw("acme", "project", "T-2")

      expect(document.branchAutoLinkDisabled).toBeUndefined()
      expect(raw.content).not.toContain("branchAutoLinkDisabled")
    }).pipe(Effect.provide(TestLayer))
  )

  it.effect("reads a stored type other as no type and writes null", () =>
    Effect.gen(function* () {
      const markdown = yield* Markdown.Markdown
      const docs = yield* TicketDocs.TicketDocs
      yield* markdown.createTicketFile(
        "acme",
        "project",
        "T-4",
        {
          id: "T-4",
          title: "Ticket",
          status: "todo",
          type: "other",
          rank: "a0",
          createdBy: "user-1",
          createdAt: "2026-09-07T10:00:00Z",
          updatedAt: "2026-09-07T10:00:00Z"
        },
        "# Ticket\n"
      )

      const document = yield* docs.read("acme", "project", "T-4")
      expect(document.type).toBeNull()

      yield* docs.restore(project, {
        ...document,
        title: "Renamed"
      })
      const written = yield* markdown.readTicketFileRaw(
        "acme",
        "project",
        "T-4"
      )
      expect(written.content).toContain("type: null")
      expect((yield* docs.read("acme", "project", "T-4")).type).toBeNull()
    }).pipe(Effect.provide(TestLayer))
  )

  it.effect("decodes the singular assignee field", () =>
    Effect.gen(function* () {
      const markdown = yield* Markdown.Markdown
      const docs = yield* TicketDocs.TicketDocs
      yield* markdown.createTicketFile(
        "acme",
        "project",
        "T-4",
        {
          id: "T-4",
          title: "Ticket",
          status: "todo",
          type: TypeKey.make("chore"),
          priority: "med",
          rank: "a0",
          tags: [],
          branch: null,
          pr: null,
          prState: null,
          lastTransitionedPr: null,
          assignee: "user-1",
          archivedAt: null,
          createdBy: "user-2",
          createdAt: "2026-09-07T10:00:00Z",
          updatedAt: "2026-09-07T10:00:00Z"
        },
        "# Ticket\n"
      )

      const document = yield* docs.read("acme", "project", "T-4")
      expect(document.assignees).toEqual(["user-1"])
    }).pipe(Effect.provide(TestLayer))
  )
})

describe("TicketDocs branches persistence", () => {
  it.effect("writes the ticket's branch and its stack as one list", () =>
    Effect.gen(function* () {
      const docs = yield* TicketDocs.TicketDocs
      const stack = [
        {
          branch: "feat/T-21-ui",
          base: "chore/branch-matching",
          pr: 42,
          prState: "merged" as const,
          landed: true
        },
        {
          branch: "feat/T-21-polish",
          base: "feat/T-21-ui",
          pr: 43,
          prState: "open" as const,
          prDraft: true
        },
        { branch: "feat/T-21-docs" }
      ]
      yield* docs.create(project, {
        ...ticketDocument("T-21"),
        pr: 41,
        prState: "merged",
        prBase: "main",
        lastTransitionedPr: 41,
        stack,
        ignoredBranches: ["feat/T-21-spike"]
      })

      const document = yield* docs.read("acme", "project", "T-21")
      const raw = yield* docs.readRaw("acme", "project", "T-21")

      expect(document).toMatchObject({
        branch: "chore/branch-matching",
        pr: 41,
        prState: "merged",
        prBase: "main",
        lastTransitionedPr: 41,
        stack,
        ignoredBranches: ["feat/T-21-spike"]
      })
      expect(raw.content).toContain(
        [
          "branches:",
          "  - branch: chore/branch-matching",
          "    base: main",
          "    pr: 41",
          "    prState: merged",
          "    landed: true",
          "  - branch: feat/T-21-ui"
        ].join("\n")
      )
      expect(raw.content).toContain("ignoredBranches:\n  - feat/T-21-spike")
      expect(raw.content).not.toMatch(/^(pr|prState|lastTransitionedPr):/m)
    }).pipe(Effect.provide(TestLayer))
  )

  it.effect("writes no git keys for a ticket without a branch", () =>
    Effect.gen(function* () {
      const docs = yield* TicketDocs.TicketDocs
      yield* docs.create(project, {
        ...ticketDocument("T-22"),
        branch: null,
        stack: [],
        ignoredBranches: []
      })

      const raw = yield* docs.readRaw("acme", "project", "T-22")

      expect(raw.content).not.toMatch(
        /^(branches|ignoredBranches|branch|pr|prState|lastTransitionedPr):/m
      )
    }).pipe(Effect.provide(TestLayer))
  )

  it.effect("drops the stack when the ticket's own branch is cleared", () =>
    Effect.gen(function* () {
      const docs = yield* TicketDocs.TicketDocs
      yield* docs.create(project, {
        ...ticketDocument("T-24"),
        branch: null,
        stack: [{ branch: "feat/T-24-ui", base: "feat/T-24" }]
      })

      const document = yield* docs.read("acme", "project", "T-24")
      const raw = yield* docs.readRaw("acme", "project", "T-24")

      expect(document.branch).toBeNull()
      expect(document.stack).toBeUndefined()
      expect(raw.content).not.toMatch(/^branches:/m)
    }).pipe(Effect.provide(TestLayer))
  )

  it.effect("rejects a branches list that repeats a branch", () =>
    Effect.gen(function* () {
      const markdown = yield* Markdown.Markdown
      const docs = yield* TicketDocs.TicketDocs
      yield* markdown.createTicketFile(
        "acme",
        "project",
        "T-25",
        {
          id: "T-25",
          title: "Ticket",
          status: "todo",
          type: TypeKey.make("chore"),
          priority: "med",
          rank: "a0",
          tags: [],
          branches: [
            { branch: "feat/T-25" },
            { branch: "feat/T-25-ui", base: "feat/T-25" },
            { branch: "feat/T-25-ui", base: "feat/T-25" }
          ],
          assignees: [],
          archivedAt: null,
          createdBy: "user-1",
          createdAt: "2026-09-07T10:00:00Z",
          updatedAt: "2026-09-07T10:00:00Z"
        },
        "# Ticket\n"
      )

      const error = yield* Effect.flip(docs.read("acme", "project", "T-25"))
      expect(error._tag).toBe("MalformedTicketDocument")
    }).pipe(Effect.provide(TestLayer))
  )

  it.effect("reads a ticket file written before the branches list", () =>
    Effect.gen(function* () {
      const markdown = yield* Markdown.Markdown
      const docs = yield* TicketDocs.TicketDocs
      yield* markdown.createTicketFile(
        "acme",
        "project",
        "T-23",
        {
          id: "T-23",
          title: "Ticket",
          status: "todo",
          type: TypeKey.make("chore"),
          priority: "med",
          rank: "a0",
          tags: [],
          branch: "feat/T-23",
          pr: 7,
          prState: "open",
          prDraft: true,
          lastTransitionedPr: 6,
          assignees: [],
          archivedAt: null,
          createdBy: "user-1",
          createdAt: "2026-09-07T10:00:00Z",
          updatedAt: "2026-09-07T10:00:00Z"
        },
        "# Ticket\n"
      )

      const document = yield* docs.read("acme", "project", "T-23")
      expect(document).toMatchObject({
        branch: "feat/T-23",
        pr: 7,
        prState: "open",
        prDraft: true,
        lastTransitionedPr: 6
      })

      yield* docs.restore(project, document)
      const raw = yield* docs.readRaw("acme", "project", "T-23")
      expect(raw.content).toContain(
        "branches:\n  - branch: feat/T-23\n    pr: 7\n    prState: open\n    prDraft: true\n"
      )
      const rewritten = yield* docs.read("acme", "project", "T-23")
      expect(rewritten.lastTransitionedPr).toBeNull()
    }).pipe(Effect.provide(TestLayer))
  )
})

describe("TicketDocs estimate persistence", () => {
  it.effect("writes each estimate unit as a self-describing token", () =>
    Effect.gen(function* () {
      const docs = yield* TicketDocs.TicketDocs
      const cases = [
        ["T-11", { unit: "points", value: 5 }, "estimate: 5\n"],
        ["T-12", { unit: "tshirt", value: "M" }, "estimate: M\n"],
        ["T-13", { unit: "time", minutes: 90 }, "estimate: 90m\n"]
      ] as const
      for (const [id, estimate, token] of cases) {
        yield* docs.create(project, {
          ...ticketDocument(id),
          estimate
        })
        const raw = yield* docs.readRaw("acme", "project", id)
        const document = yield* docs.read("acme", "project", id)
        expect(raw.content).toContain(token)
        expect(document.estimate).toEqual(estimate)
      }
    }).pipe(Effect.provide(TestLayer))
  )

  it.effect("omits the key for an unestimated ticket", () =>
    Effect.gen(function* () {
      const docs = yield* TicketDocs.TicketDocs
      yield* docs.create(project, ticketDocument("T-14"))
      const raw = yield* docs.readRaw("acme", "project", "T-14")
      expect(raw.content).not.toContain("estimate")
    }).pipe(Effect.provide(TestLayer))
  )

  it.effect("reads a hand-written estimate outside the scales as none", () =>
    Effect.gen(function* () {
      const markdown = yield* Markdown.Markdown
      const docs = yield* TicketDocs.TicketDocs
      yield* markdown.createTicketFile(
        "acme",
        "project",
        "T-15",
        {
          id: "T-15",
          title: "Ticket",
          status: "todo",
          type: TypeKey.make("chore"),
          priority: "med",
          rank: "a0",
          estimate: "XXL",
          tags: [],
          branch: null,
          assignees: [],
          createdBy: "user-1",
          createdAt: "2026-09-07T10:00:00Z",
          updatedAt: "2026-09-07T10:00:00Z"
        },
        "# Ticket\n"
      )
      const document = yield* docs.read("acme", "project", "T-15")
      expect(document.estimate).toBeUndefined()
    }).pipe(Effect.provide(TestLayer))
  )
})

describe("TicketDocs due date persistence", () => {
  it.effect("writes the day into frontmatter and drops it once cleared", () =>
    Effect.gen(function* () {
      const docs = yield* TicketDocs.TicketDocs
      yield* docs.create(project, {
        ...ticketDocument("T-17"),
        due: "2027-02-12"
      })
      const filed = yield* docs.read("acme", "project", "T-17")
      const filedRaw = yield* docs.readRaw("acme", "project", "T-17")
      yield* docs.restore(project, ticketDocument("T-17"))
      const clearedRaw = yield* docs.readRaw("acme", "project", "T-17")

      expect(filed.due).toBe("2027-02-12")
      expect(filedRaw.content).toMatch(/^due: ['"]?2027-02-12['"]?$/m)
      expect(clearedRaw.content).not.toContain("due:")
    }).pipe(Effect.provide(TestLayer))
  )

  it.effect.each([
    ["2027-02-12", "2027-02-12"],
    ["'2027-02-12'", "2027-02-12"],
    ["'2027-02-30'", undefined],
    ["", undefined],
    ["soon", undefined]
  ] as const)("reads a hand-written due: %s as %s", ([written, due]) =>
    Effect.gen(function* () {
      const docs = yield* TicketDocs.TicketDocs
      const fs = yield* FileSystem.FileSystem
      const markdown = yield* Markdown.Markdown
      yield* docs.create(project, ticketDocument("T-18"))
      const path = `${markdown.projectDir("acme", "project")}/tickets/T-18.md`
      const content = yield* fs.readFileString(path)
      yield* fs.writeFileString(
        path,
        content.replace("---\n", `---\ndue: ${written}\n`)
      )
      const document = yield* docs.read("acme", "project", "T-18")
      expect(document.due).toBe(due)
    }).pipe(Effect.provide(TestLayer))
  )
})

describe("TicketDocs due date history persistence", () => {
  it.effect("keeps the moves and their reasons in frontmatter", () =>
    Effect.gen(function* () {
      const docs = yield* TicketDocs.TicketDocs
      const dueHistory = [
        {
          from: "2027-02-12",
          to: "2027-02-26",
          by: "user-1",
          at: DateTime.toDate(DateTime.makeUnsafe("2027-02-10T09:00:00.000Z")),
          reason: "Client delivered copy late"
        }
      ]
      yield* docs.create(project, {
        ...ticketDocument("T-19"),
        due: "2027-02-26",
        dueHistory
      })
      const filed = yield* docs.read("acme", "project", "T-19")
      const raw = yield* docs.readRaw("acme", "project", "T-19")

      expect(filed.dueHistory).toEqual(dueHistory)
      expect(raw.content).toContain("reason: Client delivered copy late")
    }).pipe(Effect.provide(TestLayer))
  )
})

describe("TicketDocs epic parent persistence", () => {
  it.effect(
    "writes the parent into frontmatter and drops it once cleared",
    () =>
      Effect.gen(function* () {
        const docs = yield* TicketDocs.TicketDocs
        yield* docs.create(project, {
          ...ticketDocument("T-16"),
          parent: ticketId("T-1")
        })

        const filed = yield* docs.read("acme", "project", "T-16")
        const filedRaw = yield* docs.readRaw("acme", "project", "T-16")
        yield* docs.restore(project, ticketDocument("T-16"))
        const clearedRaw = yield* docs.readRaw("acme", "project", "T-16")

        expect(filed.parent).toBe("T-1")
        expect(filedRaw.content).toContain("parent: T-1")
        expect(clearedRaw.content).not.toContain("parent:")
      }).pipe(Effect.provide(TestLayer))
  )
})

const captureActivity = <A, E>(
  run: (
    docs: TicketDocs.TicketDocs["Service"]
  ) => Effect.Effect<A, E, ActivityActor>,
  actor: ActivityActor["Service"] = ActivityActor.user("user-2")
) => {
  const recorded: Array<RecordedActivity> = []
  return Effect.gen(function* () {
    const docs = yield* TicketDocs.TicketDocs
    yield* docs.create(project, ticketDocument("T-1"))
    const result = yield* run(docs).pipe(
      Effect.provideService(ActivityActor, actor)
    )
    return { recorded, result }
  }).pipe(Effect.provide(testLayer(recordingTicketActivity(recorded))))
}

describe("TicketDocs activity capture", () => {
  const later = DateTime.toDate(DateTime.makeUnsafe("2026-09-08T10:00:00Z"))

  it.effect("captures estimate-only additions, changes and removals", () =>
    Effect.gen(function* () {
      const initial: Estimate = { unit: "points", value: 3 }
      const changed: Estimate = { unit: "time", minutes: 90 }
      const { recorded } = yield* captureActivity((docs) =>
        Effect.gen(function* () {
          for (const estimate of [
            initial,
            { ...initial },
            changed,
            undefined
          ]) {
            yield* docs.update(project, "T-1", (ticket) =>
              Effect.succeed({ ...ticket, estimate, updatedAt: later })
            )
          }
        })
      )
      expect(recorded.map((entry) => entry.changes)).toEqual([
        [
          {
            ticketId: "T-1",
            change: { kind: "estimate_changed", from: null, to: initial }
          }
        ],
        [
          {
            ticketId: "T-1",
            change: { kind: "estimate_changed", from: initial, to: changed }
          }
        ],
        [
          {
            ticketId: "T-1",
            change: { kind: "estimate_changed", from: changed, to: null }
          }
        ]
      ])
    })
  )

  it.effect(
    "snapshots the description before and after an edit, and only then",
    () => {
      const recorded: Array<RecordedActivity> = []
      return Effect.gen(function* () {
        const docs = yield* TicketDocs.TicketDocs
        const markdown = yield* Markdown.Markdown
        const fs = yield* FileSystem.FileSystem
        const history = `${markdown.projectDir("acme", "project")}/history`
        yield* docs.create(project, ticketDocument("T-1"))
        const edit = (
          change: Partial<TicketDocs.TicketDocument>,
          silent = false
        ) =>
          docs.update(
            project,
            "T-1",
            (ticket) =>
              Effect.succeed({ ...ticket, ...change, updatedAt: later }),
            { silent }
          )

        yield* edit({ title: "Renamed", status: ticketStatus("done") })
        yield* edit({ body: "# Quietly rewritten\n" }, true)
        expect(yield* fs.exists(history)).toBe(false)

        yield* edit({ body: "# Rewritten\n" })
        const change = recorded.at(-1)?.changes[0]?.change
        const hashes =
          change?.kind === "description_edited"
            ? [change.fromHash ?? "", change.toHash ?? ""]
            : []
        expect(
          yield* Effect.forEach(hashes, (hash) =>
            markdown.readDescriptionSnapshot("acme", "project", hash)
          )
        ).toEqual(["# Quietly rewritten", "# Rewritten"])
      }).pipe(
        Effect.provideService(ActivityActor, ActivityActor.user("user-2")),
        Effect.provide(testLayer(recordingTicketActivity(recorded)))
      )
    }
  )

  it.effect("records a relation change on both tickets from one write", () =>
    Effect.gen(function* () {
      const { recorded, result } = yield* captureActivity((docs) =>
        Effect.gen(function* () {
          yield* docs.update(project, "T-1", (ticket) =>
            Effect.succeed({
              ...ticket,
              blockedBy: [ticketId("T-2")],
              updatedAt: later
            })
          )
          yield* docs.update(project, "T-1", (ticket) => {
            const { blockedBy: _blockedBy, ...rest } = ticket
            return Effect.succeed({ ...rest, updatedAt: later })
          })
          return yield* docs.readRaw("acme", "project", "T-1")
        })
      )
      expect(recorded.map((entry) => entry.changes)).toEqual([
        [
          {
            ticketId: "T-1",
            change: {
              kind: "relation_added",
              relation: "blockedBy",
              ticket: "T-2"
            }
          },
          {
            ticketId: "T-2",
            change: {
              kind: "relation_added",
              relation: "blocking",
              ticket: "T-1"
            }
          }
        ],
        [
          {
            ticketId: "T-1",
            change: {
              kind: "relation_removed",
              relation: "blockedBy",
              ticket: "T-2"
            }
          },
          {
            ticketId: "T-2",
            change: {
              kind: "relation_removed",
              relation: "blocking",
              ticket: "T-1"
            }
          }
        ]
      ])
      expect(result.content).not.toMatch(/^blockedBy:/m)
    })
  )

  it.effect("records the diff as the acting user and stamps updatedBy", () =>
    Effect.gen(function* () {
      const { recorded, result } = yield* captureActivity((docs) =>
        docs.update(project, "T-1", (ticket) =>
          Effect.succeed({
            ...ticket,
            status: ticketStatus("done"),
            updatedAt: later
          })
        )
      )
      expect(result.updatedBy).toBe("user-2")
      expect(recorded).toEqual([
        {
          document: {
            kind: "ticket",
            id: "T-1",
            content: expect.stringContaining("status: done")
          },
          actor: ActivityActor.user("user-2"),
          cause: null,
          changes: [
            {
              ticketId: "T-1",
              change: { kind: "status_changed", from: "todo", to: "done" }
            }
          ]
        }
      ])
    })
  )

  it.effect("keeps updatedBy for system actors", () =>
    Effect.gen(function* () {
      const { recorded, result } = yield* captureActivity(
        (docs) =>
          docs.update(project, "T-1", (ticket) =>
            Effect.succeed({
              ...ticket,
              pr: 4,
              prState: "merged" as const,
              updatedAt: later
            })
          ),
        ActivityActor.system("github")
      )
      expect(result.updatedBy).toBe("user-1")
      expect(recorded.map((entry) => entry.actor)).toEqual([
        ActivityActor.system("github")
      ])
    })
  )

  it.effect(
    "records nothing for comment-region writes or unchanged tickets",
    () =>
      Effect.gen(function* () {
        const { recorded, result } = yield* captureActivity((docs) =>
          docs
            .update(project, "T-1", (ticket) =>
              Effect.succeed({
                ...ticket,
                commentsRegion: "<!-- comments:start -->\n<!-- comments:end -->"
              })
            )
            .pipe(
              Effect.andThen(
                docs.update(project, "T-1", (ticket) => Effect.succeed(ticket))
              )
            )
        )
        expect(result.updatedBy).toBe("user-1")
        expect(recorded).toEqual([])
      })
  )

  it.effect("gives status changes their own cause in the same write", () =>
    Effect.gen(function* () {
      const { recorded } = yield* captureActivity((docs) =>
        docs.update(
          project,
          "T-1",
          (ticket) =>
            Effect.succeed({
              ...ticket,
              status: ticketStatus("done"),
              pr: 42,
              prState: "merged" as const,
              updatedAt: later
            }),
          { statusCause: "git_automation" }
        )
      )
      expect(recorded).toHaveLength(1)
      expect(recorded[0].cause).toBeNull()
      expect(
        recorded[0].changes.map((entry) => [entry.change.kind, entry.cause])
      ).toEqual([
        ["status_changed", "git_automation"],
        ["pr_merged", undefined]
      ])
    })
  )

  it.effect("clears the flag when the ticket moves to a finished status", () =>
    Effect.gen(function* () {
      const flag = { reason: "Needs a decision", by: "user-1", at: later }
      const { recorded, result } = yield* captureActivity((docs) =>
        Effect.gen(function* () {
          yield* docs.update(project, "T-1", (ticket) =>
            Effect.succeed({ ...ticket, flag, updatedAt: later })
          )
          yield* docs.update(project, "T-1", (ticket) =>
            Effect.succeed({
              ...ticket,
              status: ticketStatus("in_progress"),
              updatedAt: later
            })
          )
          yield* docs.update(project, "T-1", (ticket) =>
            Effect.succeed({
              ...ticket,
              status: ticketStatus("done"),
              updatedAt: later
            })
          )
          return yield* docs.read("acme", "project", "T-1")
        })
      )
      expect(result.flag).toBeUndefined()
      expect(
        recorded.map((entry) => entry.changes.map(({ change }) => change.kind))
      ).toEqual([
        ["flagged"],
        ["status_changed"],
        ["status_changed", "unflagged"]
      ])
    })
  )

  it.effect("passes the cause, appends extra changes, and honours silent", () =>
    Effect.gen(function* () {
      const { recorded } = yield* captureActivity((docs) =>
        docs
          .update(
            project,
            "T-1",
            (ticket) =>
              Effect.succeed({ ...ticket, title: "Renamed", updatedAt: later }),
            {
              cause: "status_removed",
              extra: [{ kind: "split", into: [ticketId("T-2")] }]
            }
          )
          .pipe(
            Effect.andThen(
              docs.update(
                project,
                "T-1",
                (ticket) =>
                  Effect.succeed({
                    ...ticket,
                    title: "Again",
                    updatedAt: later
                  }),
                { silent: true }
              )
            )
          )
      )
      expect(recorded).toHaveLength(1)
      expect(recorded[0].cause).toBe("status_removed")
      expect(recorded[0].changes.map((entry) => entry.change.kind)).toEqual([
        "title_changed",
        "split"
      ])
    })
  )

  const gatedActivity = Effect.gen(function* () {
    const armed = yield* Deferred.make<void>()
    const landed = yield* Deferred.make<void>()
    const gate = yield* Deferred.make<void>()
    const layer = Layer.succeed(
      TicketActivity.TicketActivity,
      TicketActivity.TicketActivity.of({
        record: (_orgSlug, _slug, _document, _changes, _cause, write) =>
          Effect.gen(function* () {
            const result = yield* write
            if (yield* Deferred.isDone(armed)) {
              yield* Deferred.succeed(landed, undefined)
              yield* Deferred.await(gate)
            }
            return result
          }),
        recover: () => Effect.void,
        release: () => Effect.void,
        removeTicket: () => Effect.void,
        page: () => Effect.succeed([]),
        descriptionEdits: () => Effect.succeed([]),
        copyDescriptionHistory: () => Effect.succeed(new Map()),
        descriptionSnapshotTexts: () => Effect.succeed([]),
        pruneDescriptionHistory: () => Effect.void
      })
    )
    const interruptAfterWrite = <A, E>(fiber: Fiber.Fiber<A, E>) =>
      Effect.gen(function* () {
        yield* Deferred.await(landed)
        const interrupt = yield* Fiber.interrupt(fiber).pipe(
          Effect.forkChild({ startImmediately: true })
        )
        yield* Deferred.succeed(gate, undefined)
        yield* Fiber.await(interrupt)
      })
    return {
      layer,
      arm: Deferred.succeed(armed, undefined),
      interruptAfterWrite
    }
  })

  it.effect(
    "persists the index when update is interrupted after the write",
    () =>
      Effect.gen(function* () {
        const gated = yield* gatedActivity
        const persisted = yield* Deferred.make<string>()
        yield* Effect.gen(function* () {
          const docs = yield* TicketDocs.TicketDocs
          yield* docs.create(project, ticketDocument("T-1"))
          yield* gated.arm
          const fiber = yield* docs
            .update(
              project,
              "T-1",
              (ticket) =>
                Effect.succeed({
                  ...ticket,
                  title: "Renamed",
                  updatedAt: later
                }),
              {
                onSaved: (document) =>
                  Deferred.succeed(persisted, document.title).pipe(
                    Effect.asVoid
                  )
              }
            )
            .pipe(
              Effect.provideService(
                ActivityActor,
                ActivityActor.user("user-2")
              ),
              Effect.forkChild
            )
          yield* gated.interruptAfterWrite(fiber)
          expect(yield* Deferred.isDone(persisted)).toBe(true)
          expect(yield* Deferred.await(persisted)).toBe("Renamed")
        }).pipe(Effect.provide(testLayer(gated.layer)))
      })
  )

  it.effect(
    "persists the index when create is interrupted after the write",
    () =>
      Effect.gen(function* () {
        const gated = yield* gatedActivity
        const persisted = yield* Deferred.make<string>()
        yield* Effect.gen(function* () {
          const docs = yield* TicketDocs.TicketDocs
          yield* gated.arm
          const fiber = yield* docs
            .create(project, ticketDocument("T-1"), {
              onSaved: (document) => {
                Deferred.doneUnsafe(persisted, Effect.succeed(document.id))
              }
            })
            .pipe(Effect.forkChild)
          yield* gated.interruptAfterWrite(fiber)
          expect(yield* Deferred.isDone(persisted)).toBe(true)
        }).pipe(Effect.provide(testLayer(gated.layer)))
      })
  )
})

const editTicket = (change: Partial<TicketDocs.TicketDocument>) =>
  Effect.flatMap(TicketDocs.TicketDocs, (docs) =>
    docs.update(project, "T-1", (ticket) =>
      Effect.succeed({ ...ticket, ...change })
    )
  ).pipe(Effect.provideService(ActivityActor, ActivityActor.user("user-1")))

const makeFixture = () => {
  const attachments = makeRecordingAttachments()
  const figmaLinks = makeRecordingFigmaLinks()
  const indexed = new Map<string, TicketDocs.TicketDocument>()
  const layer = testLayer(
    passthroughTicketActivity,
    Layer.mergeAll(
      attachments.layer,
      figmaLinks.layer,
      makeFakeTicketIndex(indexed)
    )
  )
  return { attachments, figmaLinks, indexed, layer }
}

describe("TicketDocs publishing", () => {
  const image = "![shot.png](/api/attachments/acme/01M86XCQF6DNXKW6G3NPABJ79H)"
  const design = "https://www.figma.com/design/FILEKEY123/Spec"

  it.effect(
    "puts every saved ticket in the index and takes it out again",
    () => {
      const { indexed, layer } = makeFixture()
      return Effect.gen(function* () {
        const docs = yield* TicketDocs.TicketDocs
        yield* docs.create(project, ticketDocument("T-1"))
        expect(indexed.get("T-1")?.title).toBe(ticketDocument("T-1").title)

        yield* editTicket({ title: "Renamed" })
        expect(indexed.get("T-1")?.title).toBe("Renamed")

        yield* docs.restore(project, ticketDocument("T-1"))
        expect(indexed.get("T-1")?.title).toBe(ticketDocument("T-1").title)

        yield* docs.remove(project, "T-1")
        expect(indexed.has("T-1")).toBe(false)

        yield* docs.create(project, ticketDocument("T-2"))
        yield* docs.discard(project, "T-2")
        expect(indexed.has("T-2")).toBe(false)
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect("updates links only when a save adds or drops one", () => {
    const { attachments, figmaLinks, layer } = makeFixture()
    return Effect.gen(function* () {
      const docs = yield* TicketDocs.TicketDocs
      yield* docs.create(project, ticketDocument("T-1"))
      yield* editTicket({ body: "No links" })
      expect(attachments.calls).toEqual([])
      expect(figmaLinks.calls).toEqual([])

      yield* editTicket({ body: `${image} ${design}` })
      yield* editTicket({ title: "Renamed" })
      yield* editTicket({ body: "After" })
      expect(attachments.calls.map(({ body }) => body.includes(image))).toEqual(
        [true, false]
      )
      expect(figmaLinks.calls.map(({ body }) => body.includes(design))).toEqual(
        [true, false]
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect("still saves and indexes when the history can't be read", () => {
    const attachments = makeRecordingAttachments()
    const indexed = new Map<string, TicketDocs.TicketDocument>()
    const unreadableHistory = Layer.effect(
      TicketActivity.TicketActivity,
      Effect.map(TicketActivity.TicketActivity, (activity) => ({
        ...activity,
        descriptionSnapshotTexts: () => Effect.die(new Error("database down"))
      }))
    ).pipe(Layer.provide(passthroughTicketActivity))
    return Effect.gen(function* () {
      const docs = yield* TicketDocs.TicketDocs
      yield* docs.create(project, ticketDocument("T-1"))
      yield* editTicket({ title: "Renamed", body: image })
      expect(indexed.get("T-1")?.title).toBe("Renamed")
      expect(attachments.calls).toEqual([])
    }).pipe(
      Effect.provide(
        testLayer(
          unreadableHistory,
          Layer.mergeAll(
            attachments.layer,
            makeRecordingFigmaLinks().layer,
            makeFakeTicketIndex(indexed)
          )
        )
      )
    )
  })

  it.effect("drops a removed ticket's links", () => {
    const { attachments, figmaLinks, layer } = makeFixture()
    return Effect.gen(function* () {
      const docs = yield* TicketDocs.TicketDocs
      yield* docs.create(project, ticketDocument("T-1"))
      yield* docs.remove(project, "T-1")
      expect(attachments.calls).toMatchObject([{ ticketId: "T-1", body: "" }])
      expect(figmaLinks.calls).toMatchObject([{ ticketId: "T-1", body: "" }])
    }).pipe(Effect.provide(layer))
  })
})
