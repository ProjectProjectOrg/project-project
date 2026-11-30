import { it } from "@effect/vitest"
import { assertTrue } from "@effect/vitest/utils"
import { EMPTY_TICKET_RELATIONS, TypeKey } from "@pp/shared"
import { GroupColor } from "@pp/shared"
import {
  ActivityActor,
  GroupId,
  NotFound,
  TicketId,
  TicketStatus,
  ProjectScope,
  TicketRank
} from "@pp/shared"
import type { Estimate, GroupDetail, OrgRole, Role } from "@pp/shared"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as TestClock from "effect/testing/TestClock"
import * as Tracer from "effect/Tracer"
import { expect } from "vitest"

import { projectScope } from "../access/testing"
import * as TicketBranchIndex from "../git/TicketBranchIndex"
import * as KeyedLock from "../locks/KeyedLock"
import * as Markdown from "../markdown/Markdown"
import { FinishedStatuses } from "../projects/FinishedStatuses"
import { entryFromDocument } from "../tickets/testing"
import * as TicketDocs from "../tickets/TicketDocs"
import * as TicketDocumentLock from "../tickets/ticketDocumentLock"
import * as TicketIndex from "../tickets/TicketIndex"
import * as GroupDocs from "./GroupDocs"
import * as Groups from "./Groups"

const isoDate = (s: string) => DateTime.toDate(DateTime.makeUnsafe(s))
const setTestNow = TestClock.setTime(
  DateTime.toEpochMillis(DateTime.makeUnsafe("2026-05-19T00:00:00.000Z"))
)

const groupId = Schema.decodeUnknownSync(GroupId)
const ticketId = Schema.decodeUnknownSync(TicketId)
const ticketStatus = Schema.decodeUnknownSync(TicketStatus)

function unexpectedTicketDocsCall(method: string) {
  return Effect.die(new Error(`unexpected TicketDocs.${method} call`))
}

const defaultTicketStatus = ticketStatus("todo")

function makeTicketDocument(
  id: string,
  status: TicketStatus = defaultTicketStatus
) {
  const now = isoDate("2026-04-01T00:00:00.000Z")
  return {
    id: ticketId(id),
    title: id,
    status,
    type: null,
    priority: "med",
    rank: TicketRank.make("a0"),
    tags: [],
    branch: null,
    pr: null,
    prState: null,
    lastTransitionedPr: null,
    assignees: [],
    archivedAt: null,
    createdBy: "user-1",
    createdAt: now,
    updatedBy: "user-1",
    updatedAt: now,
    body: "",
    commentsRegion: ""
  } satisfies TicketDocs.TicketDocument
}

function makeFakeDocs(initial?: {
  ticketIds?: ReadonlyArray<string>
  ticketStatuses?: Record<string, TicketStatus>
  ticketEstimates?: Record<string, Estimate>
  epicIds?: ReadonlyArray<string>
  groups?: Record<string, GroupDetail>
  failingTicketWrites?: ReadonlyArray<string>
  failingGroupRemovals?: ReadonlyArray<string>
}) {
  const groups = new Map<string, GroupDocs.GroupDocument>(
    Object.entries(initial?.groups ?? {})
  )
  const ticketIds = [...(initial?.ticketIds ?? [])]
  const ticketsById = new Map<string, TicketDocs.TicketDocument>(
    ticketIds.map((id) => [
      id,
      {
        ...makeTicketDocument(
          id,
          initial?.ticketStatuses?.[id] ?? defaultTicketStatus
        ),
        ...(initial?.epicIds?.includes(id)
          ? { type: TypeKey.make("epic") }
          : {}),
        estimate: initial?.ticketEstimates?.[id]
      }
    ])
  )

  const groupWrites: Array<{ id: string }> = []
  const ticketWrites: Array<{ id: string }> = []

  const groupService = {
    listIds: () => Effect.succeed([...groups.keys()].map((id) => groupId(id))),
    read: (_org: string, _slug: string, id: string) => {
      const group = groups.get(id)
      return group ? Effect.succeed(group) : Effect.fail(new NotFound())
    },
    create: (
      _org: string,
      _slug: string,
      document: GroupDocs.GroupDocument
    ) => {
      if (groups.has(document.id)) {
        return Effect.fail(new Markdown.GroupIdTaken())
      }
      groups.set(document.id, document)
      return Effect.void
    },
    write: (
      _org: string,
      _slug: string,
      id: string,
      document: GroupDocs.GroupDocument
    ) => {
      groupWrites.push({ id })
      groups.set(id, document)
      return Effect.void
    },
    writeIfExists: (
      _org: string,
      _slug: string,
      id: string,
      document: GroupDocs.GroupDocument
    ) => {
      if (!groups.has(id)) return Effect.fail(new NotFound())
      groupWrites.push({ id })
      groups.set(id, document)
      return Effect.void
    },
    remove: (_org: string, _slug: string, id: string) => {
      if (initial?.failingGroupRemovals?.includes(id))
        return Effect.fail(
          new Markdown.MarkdownError({
            cause: "remove failed",
            message: "remove failed"
          })
        )
      if (!groups.has(id)) return Effect.fail(new NotFound())
      groups.delete(id)
      return Effect.void
    },
    readRaw: () => Effect.die(new Error("unexpected GroupDocs.readRaw call"))
  } satisfies GroupDocs.GroupDocs["Service"]

  const ticketService: TicketDocs.TicketDocs["Service"] = {
    listIds: () =>
      Effect.succeed([...ticketsById.keys()].map((id) => ticketId(id))),
    read: (_org: string, _slug: string, id: string) => {
      const ticket = ticketsById.get(id)
      return ticket ? Effect.succeed(ticket) : Effect.fail(new NotFound())
    },
    create: () => unexpectedTicketDocsCall("create"),
    write: (
      _org: string,
      _slug: string,
      id: string,
      document: TicketDocs.TicketDocument
    ) => {
      ticketsById.set(id, document)
      return Effect.void
    },
    update: (org: string, slug: string, id: string, transform, onPersist) =>
      ticketService.read(org, slug, id).pipe(
        Effect.flatMap(transform),
        Effect.tap((document) =>
          initial?.failingTicketWrites?.includes(id)
            ? Effect.fail(
                new Markdown.MarkdownError({
                  cause: null,
                  message: "write failed"
                })
              )
            : Effect.sync(() => {
                ticketWrites.push({ id })
                ticketsById.set(id, document)
              })
        ),
        Effect.tap((document) =>
          onPersist ? onPersist(document) : Effect.void
        )
      ),
    remove: () => unexpectedTicketDocsCall("remove"),
    scanRaw: () => Effect.succeed([]),
    readRaw: () => unexpectedTicketDocsCall("readRaw")
  }

  const indexProject = {
    orgSlug: "org",
    organizationId: "org-1",
    projectId: "project-1",
    slug: "p"
  }

  const ticketIndexService = {
    projectsFor: () => Effect.succeed([]),
    assignedTo: () => Effect.succeed([]),
    touchedBy: () => Effect.succeed([]),
    countAssignedByStatus: () => Effect.succeed([]),
    assignedPerProject: () => Effect.succeed([]),
    projectFor: () => Effect.succeed(indexProject),
    list: (_project, requestedIds) =>
      Effect.sync(() => {
        const requested =
          requestedIds === undefined ? null : new Set(requestedIds)
        return [...ticketsById.values()]
          .filter((ticket) => requested === null || requested.has(ticket.id))
          .map((ticket) => entryFromDocument(ticket))
      }),
    gitEntries: () =>
      Effect.die(new Error("unexpected TicketIndex.gitEntries")),
    archivedIds: () => Effect.succeed([]),
    titles: () => Effect.die(new Error("unexpected TicketIndex.titles")),
    query: () => Effect.die(new Error("unexpected TicketIndex.query")),
    querySections: () =>
      Effect.die(new Error("unexpected TicketIndex.querySections")),
    sequence: () => Effect.die(new Error("unexpected TicketIndex.sequence")),
    orderKeyFor: () =>
      Effect.die(new Error("unexpected TicketIndex.orderKeyFor")),
    topRank: () => Effect.die(new Error("unexpected TicketIndex.topRank")),
    rankGap: () => Effect.die(new Error("unexpected TicketIndex.rankGap")),
    count: () => Effect.die(new Error("unexpected TicketIndex.count")),
    listIds: () => Effect.succeed([...ticketsById.keys()]),
    sprintTickets: (_project, sprintIds) =>
      Effect.sync(() =>
        [...ticketsById.values()]
          .toSorted((a, b) => (a.id < b.id ? -1 : 1))
          .flatMap((ticket) =>
            ticket.sprint !== undefined &&
            (sprintIds === undefined || sprintIds.includes(ticket.sprint))
              ? [
                  {
                    id: ticket.id,
                    sprintId: ticket.sprint,
                    status: ticket.status,
                    estimate: ticket.estimate ?? null,
                    archived: ticket.archivedAt !== null
                  }
                ]
              : []
          )
      ),
    existingIds: (_project, ticketIds) =>
      Effect.succeed(
        new Set(ticketIds.filter((ticketId) => ticketsById.has(ticketId)))
      ),
    mentionableIds: (_project, ticketIds) =>
      Effect.succeed(
        new Set(ticketIds.filter((ticketId) => ticketsById.has(ticketId)))
      ),
    movedTo: () => Effect.succeed(null),
    projectKeys: () => Effect.succeed({ current: "", former: [] }),
    syncFormerKeys: () => Effect.succeed([]),
    reserveTicketNumber: () =>
      Effect.sync(
        () =>
          Math.max(
            0,
            ...[...ticketsById.keys()].map((id) => Number(id.slice(2)))
          ) + 1
      ),
    tagUsageCounts: () => Effect.succeed({}),
    findTicketIdsByTag: () => Effect.succeed([]),
    findTicketIdsByStatus: () => Effect.succeed([]),
    upsertTicket: (_project, document) =>
      Effect.sync(() => {
        ticketsById.set(document.id, document)
      }),
    relationsOf: () => Effect.succeed(EMPTY_TICKET_RELATIONS),
    relationEdges: () => Effect.succeed([]),
    deleteTicket: (_project, id) =>
      Effect.sync(() => {
        ticketsById.delete(id)
      })
  } satisfies TicketIndex.TicketIndex["Service"]
  const ticketBranchIndexService = {
    findTicketsByBranch: () => Effect.succeed([]),
    findStackLayers: () => Effect.succeed([]),
    stacksFor: () => Effect.succeed(new Map()),
    findMergesAwaiting: () => Effect.succeed([]),
    isRepositoryBranchAttached: () => Effect.succeed(false),
    getBranchDeletedAt: () => Effect.succeed(null),
    markBranchStale: () => Effect.succeed([]),
    clearBranchStale: () => Effect.void,
    updateBranchChecks: () => Effect.succeed([])
  } satisfies TicketBranchIndex.TicketBranchIndex["Service"]

  return {
    state: { groups, ticketIds, ticketsById, groupWrites, ticketWrites },
    groupLayer: Layer.succeed(GroupDocs.GroupDocs, groupService),
    ticketLayer: Layer.succeed(TicketDocs.TicketDocs, ticketService),
    ticketIndexLayer: Layer.mergeAll(
      Layer.succeed(TicketIndex.TicketIndex, ticketIndexService),
      Layer.succeed(
        TicketBranchIndex.TicketBranchIndex,
        ticketBranchIndexService
      )
    )
  }
}

const asScope = (orgRole: OrgRole, role: Role | null) =>
  projectScope(orgRole, role, { orgSlug: "org", slug: "p" })

const scopeLayer = (role: Role = "developer") =>
  Layer.succeed(ProjectScope, asScope("member", role))

const actorLayer = Layer.succeed(ActivityActor, ActivityActor.user("user-1"))

function fakeGroups(docs?: Parameters<typeof makeFakeDocs>[0]) {
  const fakeDocs = makeFakeDocs(docs)
  return {
    state: fakeDocs.state,
    layer: Groups.layer.pipe(
      Layer.provide(fakeDocs.groupLayer),
      Layer.provide(fakeDocs.ticketLayer),
      Layer.provide(fakeDocs.ticketIndexLayer),
      Layer.provide(Layer.mergeAll(KeyedLock.layer, FinishedStatuses.baseline)),
      Layer.merge(actorLayer)
    )
  }
}

function groupsLayer(docs?: Parameters<typeof makeFakeDocs>[0]) {
  return fakeGroups(docs).layer
}

function makeGroupsLayer(
  docs?: Parameters<typeof makeFakeDocs>[0],
  projects?: { role?: Role }
) {
  return groupsLayer(docs).pipe(Layer.merge(scopeLayer(projects?.role)))
}

it.effect("create + list returns the new group", () =>
  Effect.gen(function* () {
    const groups = yield* Groups.Groups
    const created = yield* groups.create({
      name: "Backlog cleanup"
    })
    expect(created.id).toBe("G-1")
    expect(created.kind).toBe("other")

    const list = yield* groups.list()
    expect(list).toHaveLength(1)
    expect(list[0].name).toBe("Backlog cleanup")
  }).pipe(Effect.provide(makeGroupsLayer(undefined, { role: "developer" })))
)

it.effect("traces each call under its Groups span", () =>
  Effect.gen(function* () {
    const names: Array<string> = []
    const tracer = Tracer.make({
      span: (options) => {
        names.push(options.name)
        return new Tracer.NativeSpan(options)
      }
    })
    yield* Effect.gen(function* () {
      const groups = yield* Groups.Groups
      const created = yield* groups.create({ name: "Traced" })
      yield* groups.list()
      yield* groups.get(created.id)
    }).pipe(Effect.withTracer(tracer))

    expect(names.filter((name) => name.startsWith("Groups."))).toEqual([
      "Groups.create",
      "Groups.list",
      "Groups.get"
    ])
  }).pipe(Effect.provide(makeGroupsLayer(undefined, { role: "developer" })))
)

it.effect("create with kind=sprint fails for non-admin member", () =>
  Effect.gen(function* () {
    const groups = yield* Groups.Groups
    const result = yield* Effect.result(
      groups.create({
        name: "Sprint 1",
        kind: "sprint"
      })
    )
    expect(result).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "Forbidden" }
    })
  }).pipe(Effect.provide(makeGroupsLayer(undefined, { role: "developer" })))
)

it.effect("create with kind=sprint succeeds for admin", () =>
  Effect.gen(function* () {
    const groups = yield* Groups.Groups
    const created = yield* groups.create({
      name: "Sprint 1",
      kind: "sprint"
    })
    expect(created.kind).toBe("sprint")
  }).pipe(Effect.provide(makeGroupsLayer(undefined, { role: "pm" })))
)

it.effect("updateTickets rejects unknown ticket ids", () =>
  Effect.gen(function* () {
    const groups = yield* Groups.Groups
    const created = yield* groups.create({
      name: "G"
    })
    const result = yield* Effect.result(
      groups.updateTickets(created.id, {
        tickets: [ticketId("T-99")]
      })
    )
    expect(result).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "NotFound" }
    })
  }).pipe(
    Effect.provide(
      makeGroupsLayer({ ticketIds: ["T-1"] }, { role: "developer" })
    )
  )
)

it.effect("updateTickets returns NotFound before validating tickets", () =>
  Effect.gen(function* () {
    const groups = yield* Groups.Groups
    const result = yield* Effect.result(
      groups.updateTickets("G-404", {
        tickets: [ticketId("T-99")]
      })
    )
    expect(result).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "NotFound" }
    })
  }).pipe(
    Effect.provide(
      makeGroupsLayer({ ticketIds: ["T-1"] }, { role: "developer" })
    )
  )
)

it.effect("create rejects endsAt before startsAt", () =>
  Effect.gen(function* () {
    const groups = yield* Groups.Groups
    const result = yield* Effect.result(
      groups.create({
        name: "G",
        startsAt: isoDate("2026-06-01"),
        endsAt: isoDate("2026-05-01")
      })
    )
    expect(result).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "SprintInvalid" }
    })
  }).pipe(Effect.provide(makeGroupsLayer(undefined, { role: "developer" })))
)

it.effect("update rejects endsAt before existing startsAt", () =>
  Effect.gen(function* () {
    const groups = yield* Groups.Groups
    const created = yield* groups.create({
      name: "G",
      startsAt: isoDate("2026-06-01"),
      endsAt: isoDate("2026-07-01")
    })
    const result = yield* Effect.result(
      groups.update(created.id, {
        endsAt: isoDate("2026-05-15")
      })
    )
    expect(result).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "SprintInvalid" }
    })
  }).pipe(Effect.provide(makeGroupsLayer(undefined, { role: "developer" })))
)

it.effect("update rejects completedAt in the future", () =>
  Effect.gen(function* () {
    const groups = yield* Groups.Groups
    const created = yield* groups.create({ name: "G" })
    const future = DateTime.toDate(
      DateTime.add(DateTime.nowUnsafe(), { days: 1 })
    )
    const result = yield* Effect.result(
      groups.update(created.id, {
        completedAt: future
      })
    )
    expect(result).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "SprintInvalid" }
    })
  }).pipe(Effect.provide(makeGroupsLayer(undefined, { role: "developer" })))
)

it.effect("update rejects completedAt before startsAt", () =>
  Effect.gen(function* () {
    const groups = yield* Groups.Groups
    const created = yield* groups.create({
      name: "G",
      startsAt: isoDate("2026-04-01"),
      endsAt: isoDate("2026-04-30")
    })
    const result = yield* Effect.result(
      groups.update(created.id, {
        completedAt: isoDate("2026-03-01")
      })
    )
    expect(result).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "SprintInvalid" }
    })
  }).pipe(Effect.provide(makeGroupsLayer(undefined, { role: "developer" })))
)

it.effect(
  "updateTickets against a sprint auto-evicts overlapping ids from other non-completed sprints",
  () =>
    Effect.gen(function* () {
      const groups = yield* Groups.Groups
      const sprintA = yield* groups.create({
        name: "Sprint A",
        kind: "sprint",
        tickets: [ticketId("T-1"), ticketId("T-2")]
      })
      const sprintB = yield* groups.create({
        name: "Sprint B",
        kind: "sprint"
      })
      const epic = yield* groups.create({
        name: "Epic",
        tickets: [ticketId("T-1")]
      })

      const result = yield* groups.updateTickets(sprintB.id, {
        tickets: [ticketId("T-1")]
      })

      expect(result.target.id).toBe(sprintB.id)
      expect(result.target.tickets).toEqual(["T-1"])
      expect(result.evicted).toHaveLength(1)
      expect(result.evicted[0].groupId).toBe(sprintA.id)
      expect(result.evicted[0].ticketIds).toEqual(["T-1"])

      const sprintAAfter = yield* groups.get(sprintA.id)
      expect(sprintAAfter.tickets).toEqual(["T-2"])

      const epicAfter = yield* groups.get(epic.id)
      expect(epicAfter.tickets).toEqual(["T-1"])
    }).pipe(
      Effect.provide(
        makeGroupsLayer({ ticketIds: ["T-1", "T-2"] }, { role: "pm" })
      )
    )
)

it.effect(
  "create rolls back the new sprint and the tickets it moved when a move fails",
  () =>
    Effect.gen(function* () {
      const groups = yield* Groups.Groups
      yield* groups.create({
        name: "Sprint A",
        kind: "sprint",
        tickets: [ticketId("T-1")]
      })
      const failure = yield* Effect.flip(
        groups.create({
          name: "Sprint B",
          kind: "sprint",
          tickets: [ticketId("T-1"), ticketId("T-2")]
        })
      )
      expect(failure._tag).toBe("MarkdownError")
      const after = yield* groups.list()
      expect(after.map((group) => [group.id, group.tickets])).toStrictEqual([
        ["G-1", ["T-1"]]
      ])
    }).pipe(
      Effect.provide(
        makeGroupsLayer(
          { ticketIds: ["T-1", "T-2"], failingTicketWrites: ["T-2"] },
          { role: "pm" }
        )
      )
    )
)

it.effect(
  "updateTickets against a completed sprint fails with SprintCompletedImmutable",
  () =>
    Effect.gen(function* () {
      yield* setTestNow
      const groups = yield* Groups.Groups
      const sprint = yield* groups.create({
        name: "Sprint",
        kind: "sprint",
        startsAt: isoDate("2026-04-01"),
        endsAt: isoDate("2026-04-15")
      })
      yield* groups.update(sprint.id, {
        completedAt: isoDate("2026-04-15")
      })
      const result = yield* Effect.result(
        groups.updateTickets(sprint.id, {
          tickets: [ticketId("T-1")]
        })
      )
      expect(result).toMatchObject({
        _tag: "Failure",
        failure: { _tag: "SprintCompletedImmutable" }
      })
    }).pipe(
      Effect.provide(makeGroupsLayer({ ticketIds: ["T-1"] }, { role: "pm" }))
    )
)

it.effect(
  "a ticket reopened after its sprint completed stays there until it is moved, and the snapshot keeps it",
  () => {
    const fake = fakeGroups({
      ticketIds: ["T-1"],
      ticketStatuses: { "T-1": ticketStatus("done") }
    })
    return Effect.gen(function* () {
      yield* setTestNow
      const groups = yield* Groups.Groups
      const { ticketsById } = fake.state
      const completed = yield* groups.create({
        name: "Completed",
        kind: "sprint",
        startsAt: isoDate("2026-03-01"),
        endsAt: isoDate("2026-03-15"),
        tickets: [ticketId("T-1")]
      })
      yield* groups.complete(completed.id, {
        destination: { kind: "backlog" }
      })
      const reopened = ticketsById.get("T-1")
      if (reopened === undefined) throw new Error("T-1 missing")
      ticketsById.set("T-1", { ...reopened, status: ticketStatus("todo") })
      expect((yield* groups.get(completed.id)).tickets).toEqual(["T-1"])

      const active = yield* groups.create({ name: "Active", kind: "sprint" })
      const result = yield* groups.updateTickets(active.id, {
        tickets: [ticketId("T-1")]
      })

      expect(result.evicted).toEqual([
        { groupId: completed.id, ticketIds: ["T-1"] }
      ])
      const completedAfter = yield* groups.get(completed.id)
      expect(completedAfter.tickets).toEqual([])
      expect(completedAfter.snapshot).toEqual([
        { id: "T-1", status: "done", estimate: null }
      ])
    }).pipe(Effect.provide(Layer.merge(fake.layer, scopeLayer("pm"))))
  }
)

it.effect(
  "complete to backlog: 'done' tickets stay, others fall off the source",
  () =>
    Effect.gen(function* () {
      yield* setTestNow
      const groups = yield* Groups.Groups
      const sprint = yield* groups.create({
        name: "Sprint",
        kind: "sprint",
        startsAt: isoDate("2026-03-01"),
        endsAt: isoDate("2026-03-15"),
        tickets: [ticketId("T-1"), ticketId("T-2"), ticketId("T-3")]
      })

      const result = yield* groups.complete(sprint.id, {
        destination: { kind: "backlog" }
      })

      expect(result.target.completedAt).not.toBeNull()
      expect(result.target.tickets).toEqual(["T-2"])
      expect(result.carried.toSorted()).toEqual(["T-1", "T-3"])
    }).pipe(
      Effect.provide(
        makeGroupsLayer(
          {
            ticketIds: ["T-1", "T-2", "T-3"],
            ticketStatuses: {
              "T-1": ticketStatus("todo"),
              "T-2": ticketStatus("done"),
              "T-3": ticketStatus("in_progress")
            }
          },
          { role: "pm" }
        )
      )
    )
)

it.effect(
  "complete to sprint: carryover tickets land on the destination and the source keeps a snapshot",
  () =>
    Effect.gen(function* () {
      yield* setTestNow
      const groups = yield* Groups.Groups
      const source = yield* groups.create({
        name: "Source",
        kind: "sprint",
        startsAt: isoDate("2026-03-01"),
        endsAt: isoDate("2026-03-15"),
        tickets: [ticketId("T-1"), ticketId("T-2"), ticketId("T-3")]
      })
      const dest = yield* groups.create({
        name: "Dest",
        kind: "sprint",
        startsAt: isoDate("2026-03-15"),
        endsAt: isoDate("2026-03-29"),
        tickets: [ticketId("T-3"), ticketId("T-4")]
      })

      expect((yield* groups.get(source.id)).tickets).toEqual(["T-1", "T-2"])

      const result = yield* groups.complete(source.id, {
        destination: { kind: "sprint", groupId: dest.id }
      })

      expect(result.carried).toEqual(["T-1"])

      const sourceAfter = yield* groups.get(source.id)
      expect(sourceAfter.tickets).toEqual(["T-2"])
      expect(sourceAfter.completedAt).not.toBeNull()
      expect(sourceAfter.snapshot).toEqual([
        {
          id: "T-1",
          status: "todo",
          estimate: { unit: "points", value: 3 }
        },
        { id: "T-2", status: "done", estimate: null }
      ])

      const destAfter = yield* groups.get(dest.id)
      expect(destAfter.tickets).toEqual(["T-1", "T-3", "T-4"])
      expect(destAfter.completedAt).toBeNull()
    }).pipe(
      Effect.provide(
        makeGroupsLayer(
          {
            ticketIds: ["T-1", "T-2", "T-3", "T-4"],
            ticketEstimates: { "T-1": { unit: "points", value: 3 } },
            ticketStatuses: {
              "T-1": ticketStatus("todo"),
              "T-2": ticketStatus("done"),
              "T-3": ticketStatus("in_progress"),
              "T-4": ticketStatus("todo")
            }
          },
          { role: "pm" }
        )
      )
    )
)

it.effect(
  "complete on an already-completed sprint fails with SprintCompletedImmutable",
  () =>
    Effect.gen(function* () {
      yield* setTestNow
      const groups = yield* Groups.Groups
      const sprint = yield* groups.create({
        name: "Sprint",
        kind: "sprint",
        startsAt: isoDate("2026-03-01"),
        endsAt: isoDate("2026-03-15")
      })
      yield* groups.update(sprint.id, {
        completedAt: isoDate("2026-03-15")
      })

      const result = yield* Effect.result(
        groups.complete(sprint.id, {
          destination: { kind: "backlog" }
        })
      )

      expect(result).toMatchObject({
        _tag: "Failure",
        failure: { _tag: "SprintCompletedImmutable" }
      })
    }).pipe(Effect.provide(makeGroupsLayer({ ticketIds: [] }, { role: "pm" })))
)

it.effect(
  "complete fails with SprintCompletedImmutable when destination is already completed",
  () =>
    Effect.gen(function* () {
      yield* setTestNow
      const groups = yield* Groups.Groups
      const source = yield* groups.create({
        name: "Source",
        kind: "sprint",
        startsAt: isoDate("2026-03-01"),
        endsAt: isoDate("2026-03-15")
      })
      const dest = yield* groups.create({
        name: "Dest",
        kind: "sprint",
        startsAt: isoDate("2026-03-15"),
        endsAt: isoDate("2026-03-29")
      })
      yield* groups.update(dest.id, {
        completedAt: isoDate("2026-03-29")
      })

      const result = yield* Effect.result(
        groups.complete(source.id, {
          destination: { kind: "sprint", groupId: dest.id }
        })
      )

      expect(result).toMatchObject({
        _tag: "Failure",
        failure: { _tag: "SprintCompletedImmutable" }
      })
    }).pipe(Effect.provide(makeGroupsLayer({ ticketIds: [] }, { role: "pm" })))
)

it.effect("complete fails with SprintInvalid when source is not a sprint", () =>
  Effect.gen(function* () {
    const groups = yield* Groups.Groups
    const epic = yield* groups.create({
      name: "Epic",
      kind: "epic"
    })

    const result = yield* Effect.result(
      groups.complete(epic.id, {
        destination: { kind: "backlog" }
      })
    )

    expect(result).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "SprintInvalid" }
    })
  }).pipe(Effect.provide(makeGroupsLayer(undefined, { role: "pm" })))
)

it.effect(
  "complete fails with SprintInvalid when destination is not a sprint",
  () =>
    Effect.gen(function* () {
      const groups = yield* Groups.Groups
      const source = yield* groups.create({
        name: "Source",
        kind: "sprint",
        startsAt: isoDate("2026-03-01"),
        endsAt: isoDate("2026-03-15")
      })
      const epic = yield* groups.create({
        name: "Epic",
        kind: "epic"
      })

      const result = yield* Effect.result(
        groups.complete(source.id, {
          destination: { kind: "sprint", groupId: epic.id }
        })
      )

      expect(result).toMatchObject({
        _tag: "Failure",
        failure: { _tag: "SprintInvalid" }
      })
    }).pipe(Effect.provide(makeGroupsLayer(undefined, { role: "pm" })))
)

it.effect("complete fails for non-admin members", () =>
  Effect.gen(function* () {
    const groups = yield* Groups.Groups
    const result = yield* Effect.result(
      groups.complete("G-1", {
        destination: { kind: "backlog" }
      })
    )

    assertTrue(Result.isFailure(result))
    expect(["Forbidden", "NotFound"]).toContain(result.failure._tag)
  }).pipe(Effect.provide(makeGroupsLayer(undefined, { role: "developer" })))
)

function makeSprintDoc(
  id: string,
  overrides: Partial<GroupDocs.GroupDocument> = {}
) {
  const now = isoDate("2026-05-01T00:00:00.000Z")
  return {
    id: groupId(id),
    name: id,
    kind: "sprint",
    tickets: [],
    color: GroupColor.make("#abcdef"),
    startsAt: null,
    endsAt: null,
    completedAt: null,
    createdBy: "user-1",
    createdAt: now,
    updatedAt: now,
    body: "",
    ...overrides
  } satisfies GroupDocs.GroupDocument
}

it.effect("listPaged filters by kind", () =>
  Effect.gen(function* () {
    const groups = yield* Groups.Groups
    const page = yield* groups.listPaged({ kind: ["sprint"] }, undefined, 50)
    expect(page.items.map((g) => g.id)).toEqual(["G-1", "G-3"])
  }).pipe(
    Effect.provide(
      makeGroupsLayer(
        {
          groups: {
            "G-1": makeSprintDoc("G-1"),
            "G-2": makeSprintDoc("G-2", { kind: "epic" }),
            "G-3": makeSprintDoc("G-3")
          }
        },
        { role: "pm" }
      )
    )
  )
)

it.effect("listPaged active=true keeps only running sprints", () =>
  Effect.gen(function* () {
    yield* setTestNow
    const groups = yield* Groups.Groups
    const page = yield* groups.listPaged({ active: true }, undefined, 50)
    expect(page.items.map((g) => g.id)).toEqual(["G-1"])
  }).pipe(
    Effect.provide(
      makeGroupsLayer(
        {
          groups: {
            "G-1": makeSprintDoc("G-1", {
              startsAt: isoDate("2026-04-01T00:00:00.000Z")
            }),
            "G-2": makeSprintDoc("G-2", {
              completedAt: isoDate("2026-04-15T00:00:00.000Z")
            }),
            "G-3": makeSprintDoc("G-3", { kind: "epic" })
          }
        },
        { role: "pm" }
      )
    )
  )
)

it.effect("listSprintsPaged filters by state=active", () =>
  Effect.gen(function* () {
    yield* setTestNow
    const groups = yield* Groups.Groups
    const page = yield* groups.listSprintsPaged("active", undefined, 50)
    expect(page.items.map((g) => g.id)).toEqual(["G-1"])
  }).pipe(
    Effect.provide(
      makeGroupsLayer(
        {
          groups: {
            "G-1": makeSprintDoc("G-1", {
              startsAt: isoDate("2026-04-01T00:00:00.000Z")
            }),
            "G-2": makeSprintDoc("G-2", {
              completedAt: isoDate("2026-04-15T00:00:00.000Z")
            }),
            "G-3": makeSprintDoc("G-3", {
              startsAt: isoDate("2099-01-01T00:00:00.000Z")
            }),
            "G-4": makeSprintDoc("G-4", { kind: "epic" })
          }
        },
        { role: "pm" }
      )
    )
  )
)

it.effect("listSprintsPaged filters by state=completed", () =>
  Effect.gen(function* () {
    const groups = yield* Groups.Groups
    const page = yield* groups.listSprintsPaged("completed", undefined, 50)
    expect(page.items.map((g) => g.id)).toEqual(["G-2"])
  }).pipe(
    Effect.provide(
      makeGroupsLayer(
        {
          groups: {
            "G-1": makeSprintDoc("G-1"),
            "G-2": makeSprintDoc("G-2", {
              completedAt: isoDate("2026-04-15T00:00:00.000Z")
            }),
            "G-3": makeSprintDoc("G-3", {
              startsAt: isoDate("2099-01-01T00:00:00.000Z")
            })
          }
        },
        { role: "pm" }
      )
    )
  )
)

it.effect("listSprintsPaged with no state returns all sprints, no epics", () =>
  Effect.gen(function* () {
    const groups = yield* Groups.Groups
    const page = yield* groups.listSprintsPaged(undefined, undefined, 50)
    expect(page.items.map((g) => g.id)).toEqual(["G-1", "G-2"])
  }).pipe(
    Effect.provide(
      makeGroupsLayer(
        {
          groups: {
            "G-1": makeSprintDoc("G-1"),
            "G-2": makeSprintDoc("G-2", {
              completedAt: isoDate("2026-04-15T00:00:00.000Z")
            }),
            "G-3": makeSprintDoc("G-3", { kind: "epic" })
          }
        },
        { role: "pm" }
      )
    )
  )
)

it.effect("removeTicketFromAllGroups strips the id", () =>
  Effect.gen(function* () {
    const groups = yield* Groups.Groups
    const created = yield* groups.create({
      name: "G",
      tickets: [ticketId("T-1"), ticketId("T-2")]
    })
    yield* groups.withSprints(() =>
      groups.removeTicketFromAllGroups(
        {
          orgSlug: "org",
          organizationId: "org-1",
          projectId: "project-1",
          slug: "p"
        },
        "T-1"
      )
    )
    const after = yield* groups.get(created.id)
    expect(after.tickets).toEqual(["T-2"])
  }).pipe(
    Effect.provide(
      makeGroupsLayer({ ticketIds: ["T-1", "T-2"] }, { role: "developer" })
    )
  )
)

it.effect(
  "addTickets appends novel ticket ids and preserves existing order",
  () =>
    Effect.gen(function* () {
      const groups = yield* Groups.Groups
      const created = yield* groups.create({
        name: "Sprint 1",
        kind: "sprint",
        tickets: [ticketId("T-1")]
      })
      const result = yield* groups.addTickets(created.id, [
        ticketId("T-2"),
        ticketId("T-3")
      ])
      expect(result.target.tickets).toEqual(["T-1", "T-2", "T-3"])
      expect(result.evicted).toEqual([])
    }).pipe(
      Effect.provide(
        makeGroupsLayer({ ticketIds: ["T-1", "T-2", "T-3"] }, { role: "pm" })
      )
    )
)

it.effect("epics can't be planned in a sprint", () =>
  Effect.gen(function* () {
    const groups = yield* Groups.Groups
    const sprint = yield* groups.create({ name: "Sprint 1", kind: "sprint" })
    const added = yield* groups
      .addTickets(sprint.id, [ticketId("T-1")])
      .pipe(Effect.flip)
    const created = yield* groups
      .create({
        name: "Sprint 2",
        kind: "sprint",
        tickets: [ticketId("T-1")]
      })
      .pipe(Effect.flip)
    const plainGroup = yield* groups.create({
      name: "Shortlist",
      tickets: [ticketId("T-1")]
    })

    expect(added).toMatchObject({
      _tag: "HierarchyInvalid",
      kind: "epic_in_sprint"
    })
    expect(created).toMatchObject({
      _tag: "HierarchyInvalid",
      kind: "epic_in_sprint"
    })
    expect(plainGroup.tickets).toEqual(["T-1"])
  }).pipe(
    Effect.provide(
      makeGroupsLayer({ ticketIds: ["T-1"], epicIds: ["T-1"] }, { role: "pm" })
    )
  )
)

it.effect("addTickets deduplicates against current membership", () =>
  Effect.gen(function* () {
    const groups = yield* Groups.Groups
    const created = yield* groups.create({
      name: "Sprint 1",
      kind: "sprint",
      tickets: [ticketId("T-1"), ticketId("T-2")]
    })
    const result = yield* groups.addTickets(created.id, [
      ticketId("T-1"),
      ticketId("T-3")
    ])
    expect(result.target.tickets).toEqual(["T-1", "T-2", "T-3"])
  }).pipe(
    Effect.provide(
      makeGroupsLayer({ ticketIds: ["T-1", "T-2", "T-3"] }, { role: "pm" })
    )
  )
)

it.effect("addTickets deduplicates within the request payload", () =>
  Effect.gen(function* () {
    const groups = yield* Groups.Groups
    const created = yield* groups.create({
      name: "Sprint 1",
      kind: "sprint",
      tickets: [ticketId("T-1")]
    })
    const result = yield* groups.addTickets(created.id, [
      ticketId("T-2"),
      ticketId("T-2"),
      ticketId("T-3"),
      ticketId("T-3"),
      ticketId("T-2")
    ])
    expect(result.target.tickets).toEqual(["T-1", "T-2", "T-3"])
  }).pipe(
    Effect.provide(
      makeGroupsLayer({ ticketIds: ["T-1", "T-2", "T-3"] }, { role: "pm" })
    )
  )
)

it.effect(
  "addTickets is a no-op when nothing new is added — no group write happens",
  () => {
    const fakeDocs = makeFakeDocs({ ticketIds: ["T-1", "T-2"] })
    const layer = Groups.layer.pipe(
      Layer.provide(fakeDocs.groupLayer),
      Layer.provide(fakeDocs.ticketLayer),
      Layer.provide(fakeDocs.ticketIndexLayer),
      Layer.provide(TicketDocumentLock.layer),
      Layer.provide(Layer.mergeAll(KeyedLock.layer, FinishedStatuses.baseline)),
      Layer.merge(scopeLayer("pm")),
      Layer.merge(actorLayer)
    )
    return Effect.gen(function* () {
      const groups = yield* Groups.Groups
      const created = yield* groups.create({
        name: "Sprint 1",
        kind: "sprint",
        tickets: [ticketId("T-1"), ticketId("T-2")]
      })
      const writesAfterCreate = fakeDocs.state.groupWrites.length
      const result = yield* groups.addTickets(created.id, [
        ticketId("T-1"),
        ticketId("T-2")
      ])
      expect(result.target.tickets).toEqual(["T-1", "T-2"])
      expect(result.evicted).toEqual([])
      expect(fakeDocs.state.groupWrites.length).toBe(writesAfterCreate)
    }).pipe(Effect.provide(layer))
  }
)

it.effect(
  "moving a ticket to another sprint writes only that ticket and reports where it left",
  () => {
    const fake = fakeGroups({ ticketIds: ["T-1", "T-2"] })
    return Effect.gen(function* () {
      const groups = yield* Groups.Groups
      const sprintA = yield* groups.create({
        name: "Sprint A",
        kind: "sprint",
        tickets: [ticketId("T-1"), ticketId("T-2")]
      })
      const sprintB = yield* groups.create({
        name: "Sprint B",
        kind: "sprint"
      })
      const groupWrites = fake.state.groupWrites.length
      const ticketWrites = fake.state.ticketWrites.length
      const result = yield* groups.addTickets(sprintB.id, [ticketId("T-2")])
      expect(result.target.tickets).toEqual(["T-2"])
      expect(result.evicted).toEqual([
        { groupId: sprintA.id, ticketIds: ["T-2"] }
      ])
      const a = yield* groups.get(sprintA.id)
      expect(a.tickets).toEqual(["T-1"])
      expect(fake.state.groupWrites.length).toBe(groupWrites)
      expect(fake.state.ticketWrites.slice(ticketWrites)).toEqual([
        { id: "T-2" }
      ])
    }).pipe(Effect.provide(Layer.merge(fake.layer, scopeLayer("pm"))))
  }
)

it.effect("addTickets refuses to mutate a completed sprint", () =>
  Effect.gen(function* () {
    const groups = yield* Groups.Groups
    const created = yield* groups.create({
      name: "Sprint 1",
      kind: "sprint",
      tickets: [ticketId("T-1")]
    })
    yield* groups.complete(created.id, {
      destination: { kind: "backlog" }
    })
    const outcome = yield* Effect.result(
      groups.addTickets(created.id, [ticketId("T-2")])
    )
    expect(outcome).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "SprintCompletedImmutable" }
    })
  }).pipe(
    Effect.provide(
      makeGroupsLayer({ ticketIds: ["T-1", "T-2"] }, { role: "pm" })
    )
  )
)

it.effect("addTickets serializes concurrent calls on the same project", () =>
  Effect.gen(function* () {
    const groups = yield* Groups.Groups
    const sprint = yield* groups.create({
      name: "Sprint 1",
      kind: "sprint",
      tickets: [ticketId("T-1")]
    })
    yield* Effect.all(
      [
        groups.addTickets(sprint.id, [ticketId("T-2")]),
        groups.addTickets(sprint.id, [ticketId("T-3")])
      ],
      { concurrency: "unbounded" }
    )
    const after = yield* groups.get(sprint.id)
    expect([...after.tickets].sort()).toEqual(["T-1", "T-2", "T-3"])
  }).pipe(
    Effect.provide(
      makeGroupsLayer({ ticketIds: ["T-1", "T-2", "T-3"] }, { role: "pm" })
    )
  )
)

it.effect(
  "removeTickets drops ids without replacing the rest of the list",
  () =>
    Effect.gen(function* () {
      const groups = yield* Groups.Groups
      const sprint = yield* groups.create({
        name: "Sprint 1",
        kind: "sprint",
        tickets: [ticketId("T-1"), ticketId("T-2"), ticketId("T-3")]
      })
      const result = yield* groups.removeTickets(sprint.id, [ticketId("T-2")])
      expect(result.target.tickets).toEqual(["T-1", "T-3"])
      expect(result.evicted).toEqual([])
    }).pipe(
      Effect.provide(
        makeGroupsLayer({ ticketIds: ["T-1", "T-2", "T-3"] }, { role: "pm" })
      )
    )
)

it.effect("removeTickets is a no-op when none of the ids are members", () =>
  Effect.gen(function* () {
    const groups = yield* Groups.Groups
    const sprint = yield* groups.create({
      name: "Sprint 1",
      kind: "sprint",
      tickets: [ticketId("T-1")]
    })
    const result = yield* groups.removeTickets(sprint.id, [ticketId("T-2")])
    expect(result.target.tickets).toEqual(["T-1"])
    expect(result.evicted).toEqual([])
  }).pipe(
    Effect.provide(
      makeGroupsLayer({ ticketIds: ["T-1", "T-2"] }, { role: "pm" })
    )
  )
)

it.effect("removeTickets serializes with concurrent addTickets", () =>
  Effect.gen(function* () {
    const groups = yield* Groups.Groups
    const sprint = yield* groups.create({
      name: "Sprint 1",
      kind: "sprint",
      tickets: [ticketId("T-1"), ticketId("T-2")]
    })
    yield* Effect.all(
      [
        groups.removeTickets(sprint.id, [ticketId("T-1")]),
        groups.addTickets(sprint.id, [ticketId("T-3")])
      ],
      { concurrency: "unbounded" }
    )
    const after = yield* groups.get(sprint.id)
    expect([...after.tickets].sort()).toEqual(["T-2", "T-3"])
  }).pipe(
    Effect.provide(
      makeGroupsLayer({ ticketIds: ["T-1", "T-2", "T-3"] }, { role: "pm" })
    )
  )
)

it.effect("removeTickets refuses to mutate a completed sprint", () =>
  Effect.gen(function* () {
    const groups = yield* Groups.Groups
    const created = yield* groups.create({
      name: "Sprint 1",
      kind: "sprint",
      tickets: [ticketId("T-1")]
    })
    yield* groups.complete(created.id, {
      destination: { kind: "backlog" }
    })
    const outcome = yield* Effect.result(
      groups.removeTickets(created.id, [ticketId("T-1")])
    )
    expect(outcome).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "SprintCompletedImmutable" }
    })
  }).pipe(
    Effect.provide(makeGroupsLayer({ ticketIds: ["T-1"] }, { role: "pm" }))
  )
)

it.effect("deleting a sprint takes its tickets out of it", () => {
  const fake = fakeGroups({ ticketIds: ["T-1", "T-2"] })
  return Effect.gen(function* () {
    const groups = yield* Groups.Groups
    const sprint = yield* groups.create({
      name: "Sprint 1",
      kind: "sprint",
      tickets: [ticketId("T-1"), ticketId("T-2")]
    })
    yield* groups.remove(sprint.id)
    expect(
      [...fake.state.ticketsById.values()].map((ticket) => ticket.sprint)
    ).toEqual([undefined, undefined])
    expect(fake.state.groups.has(sprint.id)).toBe(false)
  }).pipe(Effect.provide(Layer.merge(fake.layer, scopeLayer("pm"))))
})

it.effect("failed sprint deletion restores its ticket memberships", () => {
  const fake = fakeGroups({
    ticketIds: ["T-1", "T-2"],
    failingGroupRemovals: ["G-1"]
  })
  return Effect.gen(function* () {
    const groups = yield* Groups.Groups
    const sprint = yield* groups.create({
      name: "Sprint",
      kind: "sprint",
      tickets: [ticketId("T-1"), ticketId("T-2")]
    })
    const error = yield* groups.remove(sprint.id).pipe(Effect.flip)
    expect(error._tag).toBe("MarkdownError")
    expect((yield* groups.get(sprint.id)).tickets).toEqual(["T-1", "T-2"])
    expect(
      [...fake.state.ticketsById.values()].map((ticket) => ticket.sprint)
    ).toEqual([sprint.id, sprint.id])
  }).pipe(Effect.provide(Layer.merge(fake.layer, scopeLayer("pm"))))
})

it.effect(
  "setSprintMembership refuses to move a ticket whose sprint changed since it was read",
  () =>
    Effect.gen(function* () {
      const groups = yield* Groups.Groups
      const planned = yield* groups.create({ name: "Planned", kind: "sprint" })
      const other = yield* groups.create({
        name: "Other",
        kind: "sprint",
        tickets: [ticketId("T-1")]
      })

      const error = yield* Effect.flip(
        groups.setSprintMembership(ticketId("T-1"), planned.id, { from: null })
      )
      expect(error._tag).toBe("TicketChanged")
      expect((yield* groups.get(other.id)).tickets).toEqual(["T-1"])

      yield* groups.setSprintMembership(ticketId("T-1"), planned.id, {
        from: other.id
      })
      expect((yield* groups.get(planned.id)).tickets).toEqual(["T-1"])
      expect((yield* groups.get(other.id)).tickets).toEqual([])
    }).pipe(
      Effect.provide(makeGroupsLayer({ ticketIds: ["T-1"] }, { role: "pm" }))
    )
)

it.effect(
  "setSprintMembership rejects completed and deleted destinations",
  () =>
    Effect.gen(function* () {
      yield* setTestNow
      const groups = yield* Groups.Groups
      const sprint = yield* groups.create({ name: "Sprint", kind: "sprint" })
      yield* groups.update(sprint.id, {
        completedAt: isoDate("2026-04-02T00:00:00.000Z")
      })
      const completed = yield* groups
        .setSprintMembership(ticketId("T-1"), sprint.id, { from: null })
        .pipe(Effect.flip)
      expect(completed._tag).toBe("SprintCompletedImmutable")
      yield* groups.remove(sprint.id)
      const deleted = yield* groups
        .setSprintMembership(ticketId("T-1"), sprint.id, { from: null })
        .pipe(Effect.flip)
      expect(deleted._tag).toBe("NotFound")
    }).pipe(
      Effect.provide(makeGroupsLayer({ ticketIds: ["T-1"] }, { role: "pm" }))
    )
)

it.effect("lets a client read groups but not create or change them", () =>
  Effect.gen(function* () {
    const groups = yield* Groups.Groups
    const epic = yield* groups
      .create({ name: "Epic", kind: "epic" })
      .pipe(Effect.provideService(ProjectScope, asScope("member", "pm")))
    expect((yield* groups.list()).map((group) => group.id)).toStrictEqual([
      epic.id
    ])
    for (const kind of ["epic", "other", "sprint"] as const) {
      const error = yield* Effect.flip(groups.create({ name: "No", kind }))
      expect(error._tag).toBe("Forbidden")
    }
    const rename = yield* Effect.flip(groups.update(epic.id, { name: "No" }))
    expect(rename._tag).toBe("Forbidden")
  }).pipe(
    Effect.provide(groupsLayer()),
    Effect.provideService(ProjectScope, asScope("guest", "client"))
  )
)

it.effect(
  "lets developers and clients add to a sprint but not take tickets out",
  () =>
    Effect.gen(function* () {
      yield* setTestNow
      const groups = yield* Groups.Groups
      const pm = Effect.provideService(ProjectScope, asScope("member", "pm"))
      const developer = Effect.provideService(
        ProjectScope,
        asScope("member", "developer")
      )
      const client = Effect.provideService(
        ProjectScope,
        asScope("guest", "client")
      )
      const sprint = yield* groups
        .create({ name: "S", kind: "sprint", tickets: [ticketId("T-1")] })
        .pipe(pm)
      const other = yield* groups
        .create({ name: "O", kind: "sprint", tickets: [ticketId("T-4")] })
        .pipe(pm)
      yield* groups
        .update(other.id, {
          completedAt: isoDate("2026-04-02T00:00:00.000Z")
        })
        .pipe(pm)

      yield* groups.addTickets(sprint.id, [ticketId("T-2")]).pipe(developer)
      yield* groups.addTickets(sprint.id, [ticketId("T-3")]).pipe(client)

      const refused = [
        yield* Effect.flip(
          groups.removeTickets(sprint.id, [ticketId("T-1")]).pipe(developer)
        ),
        yield* Effect.flip(
          groups.addTickets(sprint.id, [ticketId("T-4")]).pipe(developer)
        ),
        yield* Effect.flip(
          groups
            .updateTickets(sprint.id, { tickets: [ticketId("T-3")] })
            .pipe(client)
        ),
        yield* Effect.flip(
          groups.create({ name: "New", kind: "sprint" }).pipe(developer)
        ),
        yield* Effect.flip(
          groups
            .complete(sprint.id, { destination: { kind: "backlog" } })
            .pipe(client)
        )
      ]
      expect(refused.map((error) => error._tag)).toStrictEqual([
        "Forbidden",
        "Forbidden",
        "Forbidden",
        "Forbidden",
        "Forbidden"
      ])
      expect((yield* groups.get(other.id).pipe(pm)).tickets).toEqual(["T-4"])

      const moved = yield* groups
        .addTickets(sprint.id, [ticketId("T-4")])
        .pipe(pm)
      expect(moved.evicted).toEqual([{ groupId: other.id, ticketIds: ["T-4"] }])
    }).pipe(
      Effect.provide(groupsLayer({ ticketIds: ["T-1", "T-2", "T-3", "T-4"] }))
    )
)

it.effect(
  "lets an org admin without a project role read groups but not plan",
  () =>
    Effect.gen(function* () {
      const groups = yield* Groups.Groups
      expect(yield* groups.list()).toStrictEqual([])
      const error = yield* Effect.flip(
        groups.create({ name: "Sprint", kind: "sprint" })
      )
      expect(error._tag).toBe("Forbidden")
    }).pipe(
      Effect.provide(groupsLayer()),
      Effect.provideService(ProjectScope, asScope("admin", null))
    )
)
