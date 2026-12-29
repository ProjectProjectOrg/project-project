import { GroupId, summarizeDueHistory, TagName, TypeKey } from "@pp/shared"
import * as DateTime from "effect/DateTime"
import * as Schema from "effect/Schema"
import { describe, expect, it } from "vitest"

import { isoDate, makeTicketDocument, ticketId, ticketStatus } from "./testing"
import type * as TicketDocs from "./TicketDocs"
import {
  applyTicketPatch,
  batchChangeOf,
  breaksEpicSprintRule,
  rebaseTicketPatch,
  revertTicketPatch,
  ticketChangeOf,
  type TicketPatch
} from "./ticketPatch"

const tagName = Schema.decodeUnknownSync(TagName)
const created = isoDate("2026-04-01T00:00:00.000Z")
const now = isoDate("2026-04-02T00:00:00.000Z")

const existing = makeTicketDocument("T-2", {
  title: "Checkout",
  status: ticketStatus("todo"),
  type: TypeKey.make("feat"),
  priority: "med",
  estimate: { unit: "points", value: 3 },
  tags: [tagName("core")],
  assignees: ["user-1"],
  parent: ticketId("T-1"),
  body: "Body"
})

describe("applyTicketPatch", () => {
  it("keeps every field the patch leaves out and stamps the editor", () => {
    expect(applyTicketPatch(existing, {}, "user-2", now)).toEqual({
      ...existing,
      updatedBy: "user-2",
      updatedAt: now
    })
  })

  it("clears the estimate and parent when the patch sets them to null", () => {
    const next = applyTicketPatch(
      existing,
      { estimate: null, parent: null },
      "user-2",
      now
    )
    expect(next.estimate).toBeUndefined()
    expect(next.parent).toBeUndefined()
  })
})

describe("applyTicketPatch flag", () => {
  const flagged = {
    ...existing,
    flag: { reason: "Waiting on the customer", by: "user-1", at: created }
  }

  it("stamps a new flag with the editor and time, dropping a blank reason", () => {
    expect(
      applyTicketPatch(existing, { flag: { reason: "  " } }, "user-2", now).flag
    ).toEqual({ by: "user-2", at: now })
  })

  it("keeps who flagged it and when if the reason is unchanged", () => {
    expect(
      applyTicketPatch(
        flagged,
        { flag: { reason: "Waiting on the customer " } },
        "user-2",
        now
      ).flag
    ).toBe(flagged.flag)
  })

  it("removes the flag when the patch sets it to null", () => {
    expect(
      applyTicketPatch(flagged, { flag: null }, "user-2", now).flag
    ).toBeUndefined()
  })
})

const change = (
  document: TicketDocs.TicketDocument,
  patch: TicketPatch,
  at: Date,
  by = "user-1"
) => applyTicketPatch(document, patch, by, at)

describe("applyTicketPatch due history", () => {
  const minutes = (count: number) =>
    DateTime.toDate(
      DateTime.add(DateTime.fromDateUnsafe(now), { minutes: count })
    )
  const promised = change(existing, { due: "2027-02-12" }, now)

  it("doesn't count the first date as a move, nor keep a reason for it", () => {
    const first = change(
      existing,
      { due: "2027-02-12", dueReason: "Kickoff" },
      now
    )
    expect(first.dueHistory).toEqual([
      { from: null, to: "2027-02-12", by: "user-1", at: now }
    ])
    expect(summarizeDueHistory(first.dueHistory ?? [])).toBeNull()
  })

  it("records a later change with its reason", () => {
    const moved = change(
      promised,
      { due: "2027-02-26", dueReason: " Copy came late " },
      minutes(11)
    )
    expect(summarizeDueHistory(moved.dueHistory ?? [])).toEqual({
      first: "2027-02-12",
      moves: 1,
      changes: [
        {
          from: "2027-02-12",
          to: "2027-02-26",
          by: "user-1",
          at: minutes(11),
          reason: "Copy came late"
        }
      ]
    })
  })

  it("updates your last move within ten minutes and keeps its reason", () => {
    const moved = change(
      promised,
      { due: "2027-02-26", dueReason: "Copy came late" },
      minutes(20)
    )
    const corrected = change(moved, { due: "2027-02-27" }, minutes(30))
    expect(corrected.dueHistory?.slice(1)).toEqual([
      {
        from: "2027-02-12",
        to: "2027-02-27",
        by: "user-1",
        at: minutes(30),
        reason: "Copy came late"
      }
    ])
  })

  it("adds a move when someone else changes the date right after", () => {
    const moved = change(promised, { due: "2027-02-26" }, minutes(1), "user-2")
    expect(summarizeDueHistory(moved.dueHistory ?? [])?.moves).toBe(1)
  })

  it("drops a move that is put back within ten minutes", () => {
    const moved = change(promised, { due: "2027-02-26" }, minutes(20))
    const back = change(moved, { due: "2027-02-12" }, minutes(21))
    expect(back.dueHistory).toEqual(promised.dueHistory)
  })

  it("treats a date set on creation as the first one", () => {
    const createdWithDue = { ...existing, due: "2027-02-12", createdAt: now }
    expect(
      summarizeDueHistory(
        change(createdWithDue, { due: "2027-02-13" }, minutes(5)).dueHistory ??
          []
      )
    ).toBeNull()
    expect(
      summarizeDueHistory(
        change(createdWithDue, { due: "2027-02-26" }, minutes(11)).dueHistory ??
          []
      )
    ).toMatchObject({ first: "2027-02-12", moves: 1 })
  })

  it("keeps the first date when a due date is cleared and set again", () => {
    const cleared = change(promised, { due: null }, minutes(20))
    const again = change(cleared, { due: "2027-03-01" }, minutes(40))
    expect(summarizeDueHistory(cleared.dueHistory ?? [])).toMatchObject({
      first: "2027-02-12",
      moves: 0
    })
    expect(summarizeDueHistory(again.dueHistory ?? [])).toMatchObject({
      first: "2027-02-12",
      moves: 1
    })
  })
})

describe("ticketChangeOf", () => {
  const cases: ReadonlyArray<
    readonly [string, TicketPatch, ReturnType<typeof ticketChangeOf>]
  > = [
    [
      "no change counts as a content edit",
      {},
      { content: true, status: false, assignees: false, due: false }
    ],
    [
      "a field set to its current value is no change",
      { title: "Checkout", status: ticketStatus("todo") },
      { content: true, status: false, assignees: false, due: false }
    ],
    [
      "a status change alone",
      { status: ticketStatus("done") },
      { content: false, status: true, assignees: false, due: false }
    ],
    [
      "an assignee change alone",
      { assignees: ["user-2"] },
      { content: false, status: false, assignees: true, due: false }
    ],
    [
      "a status change with an equal estimate",
      { status: ticketStatus("done"), estimate: { unit: "points", value: 3 } },
      { content: false, status: true, assignees: false, due: false }
    ],
    [
      "a cleared estimate",
      { status: ticketStatus("done"), estimate: null },
      { content: true, status: true, assignees: false, due: false }
    ],
    [
      "a due date alone",
      { due: "2027-02-12" },
      { content: false, status: false, assignees: false, due: true }
    ],
    [
      "a cleared parent",
      { assignees: [], parent: null },
      { content: true, status: false, assignees: true, due: false }
    ],
    [
      "a tag edit",
      { status: ticketStatus("done"), tags: [tagName("core"), tagName("ui")] },
      { content: true, status: true, assignees: false, due: false }
    ]
  ]

  it.each(cases)("%s", (_name, patch, change) => {
    expect(
      ticketChangeOf(existing, applyTicketPatch(existing, patch, "u", now))
    ).toEqual(change)
  })
})

describe("batchChangeOf", () => {
  const none = { content: false, status: false, assignees: false, due: false }
  const cases: ReadonlyArray<
    readonly [
      string,
      ReadonlyArray<ReturnType<typeof batchChangeOf>>,
      ReturnType<typeof batchChangeOf>
    ]
  > = [
    [
      "a batch where nothing changes counts as a content edit",
      [none, none],
      { content: true, status: false, assignees: false, due: false }
    ],
    [
      "unchanged tickets add nothing to the tickets that change",
      [none, { ...none, status: true }],
      { content: false, status: true, assignees: false, due: false }
    ],
    [
      "each kind of change across the batch is required",
      [
        { ...none, status: true },
        { ...none, assignees: true, due: false },
        { ...none, content: true },
        { ...none, due: true }
      ],
      { content: true, status: true, assignees: true, due: true }
    ]
  ]

  it.each(cases)("%s", (_name, changes, change) => {
    expect(batchChangeOf(changes)).toEqual(change)
  })
})

describe("breaksEpicSprintRule", () => {
  const sprintId = Schema.decodeUnknownSync(GroupId)
  const sprints = new Map(
    [
      { id: sprintId("G-1"), kind: "sprint" as const, completedAt: null },
      { id: sprintId("G-2"), kind: "sprint" as const, completedAt: null },
      { id: sprintId("G-3"), kind: "sprint" as const, completedAt: created }
    ].map((sprint) => [sprint.id, sprint])
  )
  const inSprint = (
    document: TicketDocs.TicketDocument,
    id: string | undefined
  ) => ({
    ...document,
    sprint: id === undefined ? undefined : sprintId(id)
  })
  const ticket = existing
  const epic = { ...existing, type: TypeKey.make("epic") }
  const cases: ReadonlyArray<
    readonly [
      string,
      TicketDocs.TicketDocument,
      TicketDocs.TicketDocument,
      boolean
    ]
  > = [
    [
      "becoming an epic while staying in a sprint",
      inSprint(ticket, "G-1"),
      inSprint(epic, "G-1"),
      true
    ],
    [
      "becoming an epic while leaving the sprint",
      inSprint(ticket, "G-1"),
      epic,
      false
    ],
    ["becoming an epic outside any sprint", ticket, epic, false],
    [
      "becoming an epic in a completed sprint",
      inSprint(ticket, "G-3"),
      inSprint(epic, "G-3"),
      false
    ],
    ["an epic planned into a sprint", epic, inSprint(epic, "G-1"), true],
    [
      "an epic moved to another sprint",
      inSprint(epic, "G-1"),
      inSprint(epic, "G-2"),
      true
    ],
    [
      "an epic left in the sprint it is already in",
      inSprint(epic, "G-1"),
      inSprint(epic, "G-1"),
      false
    ],
    [
      "a ticket that isn't an epic planned into a sprint",
      ticket,
      inSprint(ticket, "G-1"),
      false
    ]
  ]

  it.each(cases)("%s", (_name, before, after, breaks) => {
    expect(breaksEpicSprintRule(before, after, sprints)).toBe(breaks)
  })
})

describe("revertTicketPatch", () => {
  const written = applyTicketPatch(
    existing,
    { priority: "high", tags: [] },
    "user-2",
    now
  )
  const later = isoDate("2026-04-03T00:00:00.000Z")

  it("restores the original when nobody touched the ticket since", () => {
    expect(revertTicketPatch(existing, written, written)).toEqual(existing)
  })

  it("keeps an edit made in the meantime and reverts the rest", () => {
    const current = { ...written, title: "Renamed", updatedAt: later }
    expect(revertTicketPatch(existing, written, current)).toEqual({
      ...current,
      priority: "med",
      tags: existing.tags
    })
  })

  it("restores a flag that finishing the ticket cleared", () => {
    const flagged = {
      ...existing,
      flag: { reason: "Needs a decision", by: "user-1", at: created }
    }
    const { flag: _flag, ...finished } = {
      ...flagged,
      status: ticketStatus("done"),
      updatedAt: now
    }
    expect(revertTicketPatch(flagged, finished, finished)).toEqual(flagged)
  })

  it("leaves a field someone else changed again", () => {
    const current = {
      ...written,
      priority: "low" as const,
      tags: [],
      updatedAt: later
    }
    expect(revertTicketPatch(existing, written, current)).toEqual({
      ...current,
      tags: existing.tags
    })
  })

  it("reverts an estimate when the ticket was read back from disk", () => {
    const estimated = applyTicketPatch(
      existing,
      { estimate: { unit: "points", value: 8 } },
      "user-2",
      now
    )
    const reread = {
      ...estimated,
      estimate: { unit: "points" as const, value: 8 }
    }
    expect(reread.estimate).not.toBe(estimated.estimate)
    expect(revertTicketPatch(existing, estimated, reread)?.estimate).toEqual(
      existing.estimate
    )
  })

  it("reverts a due date and its move when read back from disk", () => {
    const moved = applyTicketPatch(
      { ...existing, due: "2027-02-12" },
      { due: "2027-02-26" },
      "user-2",
      now
    )
    const reread = {
      ...moved,
      dueHistory: moved.dueHistory?.map((entry) => ({ ...entry }))
    }
    const reverted = revertTicketPatch(
      { ...existing, due: "2027-02-12" },
      moved,
      reread
    )
    expect(reverted?.due).toBe("2027-02-12")
    expect(reverted?.dueHistory).toBeUndefined()
  })

  it("keeps type and parent together when someone changed one of them", () => {
    const epic = { ...existing, type: TypeKey.make("epic"), parent: undefined }
    const demoted = applyTicketPatch(
      epic,
      { type: TypeKey.make("feat") },
      "user-2",
      now
    )
    const current = { ...demoted, parent: ticketId("T-7"), updatedAt: later }
    expect(revertTicketPatch(epic, demoted, current)).toBeNull()
  })

  it("still reverts other fields when type and parent can't be reverted", () => {
    const epic = { ...existing, type: TypeKey.make("epic"), parent: undefined }
    const demoted = applyTicketPatch(
      epic,
      { type: TypeKey.make("feat"), priority: "high" },
      "user-2",
      now
    )
    const current = { ...demoted, parent: ticketId("T-7"), updatedAt: later }
    expect(revertTicketPatch(epic, demoted, current)).toMatchObject({
      priority: epic.priority,
      type: TypeKey.make("feat"),
      parent: "T-7"
    })
  })

  it("does nothing when every changed field was changed again", () => {
    const current = {
      ...written,
      priority: "low" as const,
      tags: [tagName("ui")],
      updatedAt: later
    }
    expect(revertTicketPatch(existing, written, current)).toBeNull()
  })
})

describe("rebaseTicketPatch", () => {
  const later = isoDate("2026-04-03T00:00:00.000Z")
  const next = applyTicketPatch(
    existing,
    { priority: "high", tags: [] },
    "user-2",
    now
  )

  it("keeps a comment written after the patch was built", () => {
    const current = {
      ...existing,
      commentsRegion: "<!-- comment -->",
      updatedAt: later
    }
    expect(rebaseTicketPatch(existing, next, current)).toEqual({
      ...current,
      priority: "high",
      tags: [],
      updatedBy: "user-2",
      updatedAt: now
    })
  })

  it("keeps a sprint set in the meantime when the patch leaves it alone", () => {
    const current = {
      ...existing,
      sprint: Schema.decodeUnknownSync(GroupId)("G-2")
    }
    expect(rebaseTicketPatch(existing, next, current).sprint).toBe("G-2")
  })

  it("drops a flag the patch cleared", () => {
    const flagged = {
      ...existing,
      flag: { reason: "Needs a decision", by: "user-1", at: created }
    }
    const { flag: _flag, ...finished } = {
      ...flagged,
      status: ticketStatus("done"),
      updatedAt: now
    }
    expect(rebaseTicketPatch(flagged, finished, flagged)).not.toHaveProperty(
      "flag"
    )
  })

  it("leaves the editor stamp alone when the patch didn't bump it", () => {
    const moved = {
      ...existing,
      sprint: Schema.decodeUnknownSync(GroupId)("G-1")
    }
    const current = { ...existing, updatedAt: later, updatedBy: "user-3" }
    expect(rebaseTicketPatch(existing, moved, current)).toEqual({
      ...current,
      sprint: "G-1"
    })
  })
})
