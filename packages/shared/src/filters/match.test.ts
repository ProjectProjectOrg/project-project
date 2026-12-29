import { TypeKey } from "@pp/shared"
import * as DateTime from "effect/DateTime"
import * as Schema from "effect/Schema"
import { describe, expect, it } from "vitest"

import { UserId } from "../auth/User"
import { statusPhaseLookup } from "../statuses/phase"
import { StatusSlug } from "../statuses/Status"
import { TagName } from "../tags/Tag"
import { makeTicket } from "../tickets/testing"
import type { Ticket } from "../tickets/Ticket"
import { TicketId } from "../tickets/Ticket"
import {
  matchesTicketFilter,
  matchesTicketQuery,
  type MatchableTicket,
  type TicketViewer
} from "./match"
import type { TicketFilter, TicketListQuery } from "./Ticket"

const decodeTicketId = Schema.decodeUnknownSync(TicketId)
const decodeTagName = Schema.decodeUnknownSync(TagName)
const s = Schema.decodeUnknownSync(StatusSlug)
const userId = Schema.decodeUnknownSync(UserId)
const isoDate = (s: string) => DateTime.toDate(DateTime.makeUnsafe(s))

const baseTicket = (overrides: Partial<Ticket> = {}) =>
  makeTicket({
    title: "Test",
    type: TypeKey.make("feat"),
    createdAt: isoDate("2026-05-01T00:00:00.000Z"),
    updatedAt: isoDate("2026-05-10T00:00:00.000Z"),
    ...overrides
  })

const viewer: TicketViewer = {
  id: userId("user-a"),
  estimation: "off",
  phaseOf: statusPhaseLookup([{ slug: "shipped", phase: "finished" }]),
  today: "2026-05-13"
}

const matchesFilter = (
  ticket: MatchableTicket,
  filter: TicketFilter,
  overrides: Partial<TicketViewer> = {}
) => matchesTicketFilter(ticket, filter, { ...viewer, ...overrides })

describe("matchesTicketFilter", () => {
  it("estimate filter only counts estimates in the project's current unit", () => {
    const points = baseTicket({ estimate: { unit: "points", value: 4 } })
    const stale = baseTicket({ estimate: { unit: "tshirt", value: "M" } })
    const none = baseTicket()
    const cases: ReadonlyArray<
      readonly [NonNullable<TicketFilter["estimate"]>, ReadonlyArray<boolean>]
    > = [
      [["M"], [false, false, false]],
      [["any"], [true, false, false]],
      [["none"], [false, true, true]],
      [["stale"], [false, true, false]],
      [[], [false, false, false]]
    ]
    for (const [estimate, expected] of cases) {
      expect(
        [points, stale, none].map((t) =>
          matchesFilter(t, { estimate }, { estimation: "points" })
        )
      ).toEqual(expected)
    }
  })

  it("status filter ORs across entries", () => {
    const t = baseTicket({ status: s("in_progress") })
    const f: TicketFilter = { status: [s("in_progress"), s("done")] }
    expect(matchesFilter(t, f)).toBe(true)
    expect(matchesFilter(baseTicket({ status: s("todo") }), f)).toBe(false)
  })

  it("empty status array matches nothing", () => {
    expect(matchesFilter(baseTicket(), { status: [] })).toBe(false)
  })

  it("type filter matches custom keys and tickets without a type", () => {
    const custom = baseTicket({ type: TypeKey.make("incident-lite") })
    const untyped = baseTicket({ type: null })
    expect(
      matchesFilter(custom, { type: [TypeKey.make("incident-lite")] })
    ).toBe(true)
    expect(matchesFilter(custom, { type: ["none"] })).toBe(false)
    expect(matchesFilter(untyped, { type: ["none"] })).toBe(true)
    expect(
      matchesFilter(untyped, {
        type: [TypeKey.make("incident-lite"), "none"]
      })
    ).toBe(true)
  })

  it("excludeType leaves out listed types and keeps every other ticket", () => {
    const custom = baseTicket({ type: TypeKey.make("incident-lite") })
    const untyped = baseTicket({ type: null })
    const epic = baseTicket({ type: TypeKey.make("epic") })
    const noEpics: TicketFilter = { excludeType: [TypeKey.make("epic")] }
    expect(matchesFilter(custom, noEpics)).toBe(true)
    expect(matchesFilter(untyped, noEpics)).toBe(true)
    expect(matchesFilter(epic, noEpics)).toBe(false)
    expect(matchesFilter(untyped, { excludeType: ["none"] })).toBe(false)
    expect(matchesFilter(epic, { excludeType: [] })).toBe(true)
    expect(
      matchesFilter(epic, {
        type: [TypeKey.make("epic"), "none"],
        excludeType: [TypeKey.make("epic")]
      })
    ).toBe(false)
    expect(
      matchesFilter(untyped, {
        type: [TypeKey.make("epic"), "none"],
        excludeType: [TypeKey.make("epic")]
      })
    ).toBe(true)
  })

  it("assignee mix matches union of unassigned + named", () => {
    const f: TicketFilter = {
      assignee: ["unassigned", userId("alice")]
    }
    expect(matchesFilter(baseTicket({ assignees: [] }), f)).toBe(true)
    expect(matchesFilter(baseTicket({ assignees: ["alice"] }), f)).toBe(true)
    expect(matchesFilter(baseTicket({ assignees: ["bob"] }), f)).toBe(false)
  })

  it("tags filter ORs across entries (any tag in common wins)", () => {
    const t = baseTicket({
      tags: [decodeTagName("bug"), decodeTagName("perf")]
    })
    expect(matchesFilter(t, { tags: [decodeTagName("bug")] })).toBe(true)
    expect(matchesFilter(t, { tags: [decodeTagName("ui")] })).toBe(false)
  })

  it("hasBranch true requires non-null branch", () => {
    expect(
      matchesFilter(baseTicket({ branch: "feat/x" }), { hasBranch: true })
    ).toBe(true)
    expect(
      matchesFilter(baseTicket({ branch: null }), { hasBranch: true })
    ).toBe(false)
  })

  it("hasBranch false requires null branch", () => {
    expect(
      matchesFilter(baseTicket({ branch: null }), { hasBranch: false })
    ).toBe(true)
    expect(
      matchesFilter(baseTicket({ branch: "feat/x" }), {
        hasBranch: false
      })
    ).toBe(false)
  })

  it("hasPr mirrors hasBranch against pr", () => {
    expect(matchesFilter(baseTicket({ pr: 7 }), { hasPr: true })).toBe(true)
    expect(matchesFilter(baseTicket({ pr: null }), { hasPr: true })).toBe(false)
  })

  it("flagged filter matches on whether the ticket has a flag", () => {
    const flagged = baseTicket({
      flag: { by: "user-1", at: isoDate("2026-11-12T09:00:00Z") }
    })
    const plain = baseTicket()
    expect(
      [flagged, plain].map((t) => matchesFilter(t, { flagged: true }))
    ).toEqual([true, false])
    expect(
      [flagged, plain].map((t) => matchesFilter(t, { flagged: false }))
    ).toEqual([false, true])
  })

  it("updatedAfter is strict greater-than", () => {
    const t = baseTicket({ updatedAt: isoDate("2026-05-10T00:00:00.000Z") })
    expect(
      matchesFilter(t, {
        updatedAfter: isoDate("2026-05-09T00:00:00.000Z")
      })
    ).toBe(true)
    expect(
      matchesFilter(t, {
        updatedAfter: isoDate("2026-05-10T00:00:00.000Z")
      })
    ).toBe(false)
    expect(
      matchesFilter(t, {
        updatedAfter: isoDate("2026-05-11T00:00:00.000Z")
      })
    ).toBe(false)
  })

  it("ANDs across fields", () => {
    const t = baseTicket({
      status: s("in_progress"),
      type: TypeKey.make("bug")
    })
    expect(
      matchesFilter(t, {
        status: [s("in_progress")],
        type: [TypeKey.make("bug")]
      })
    ).toBe(true)
    expect(
      matchesFilter(t, {
        status: [s("in_progress")],
        type: [TypeKey.make("feat")]
      })
    ).toBe(false)
  })

  it("due filter compares calendar days in weeks that start on Monday", () => {
    const days = [
      null,
      "2026-05-10",
      "2026-05-11",
      "2026-05-13",
      "2026-05-17",
      "2026-05-18",
      "2026-05-24",
      "2026-05-25"
    ]
    const matching = (
      due: NonNullable<TicketFilter["due"]>,
      today = viewer.today
    ) =>
      days.filter((day) =>
        matchesFilter(baseTicket({ due: day }), { due }, { today })
      )
    expect(matching(["overdue"])).toEqual(["2026-05-10", "2026-05-11"])
    expect(matching(["this_week"])).toEqual([
      "2026-05-11",
      "2026-05-13",
      "2026-05-17"
    ])
    expect(matching(["next_week"])).toEqual(["2026-05-18", "2026-05-24"])
    expect(matching(["this_week"], "2026-05-24")).toEqual([
      "2026-05-18",
      "2026-05-24"
    ])
    expect(matching(["any"])).toEqual(days.slice(1))
    expect(matching(["none", "overdue"])).toEqual([
      null,
      "2026-05-10",
      "2026-05-11"
    ])
    expect(matching([])).toEqual([])
  })

  it("overdue leaves out finished and archived tickets", () => {
    const due = "2026-05-01"
    const tickets = [
      baseTicket({ due }),
      baseTicket({ due, status: s("done") }),
      baseTicket({ due, status: s("shipped") }),
      baseTicket({ due, archivedAt: isoDate("2026-05-11T00:00:00.000Z") })
    ]
    expect(
      tickets.map((ticket) => matchesFilter(ticket, { due: ["overdue"] }))
    ).toEqual([true, false, false, false])
  })
})

describe("matchesTicketQuery", () => {
  it("empty query matches everything", () => {
    expect(matchesTicketQuery(baseTicket(), {}, viewer)).toBe(true)
  })

  it("hides archived tickets by default", () => {
    const archived = baseTicket({
      archivedAt: isoDate("2026-05-11T00:00:00.000Z")
    })
    expect(matchesTicketQuery(archived, {}, viewer)).toBe(false)
    expect(matchesTicketQuery(baseTicket(), {}, viewer)).toBe(true)
  })

  it("shows only archived tickets when archived filter is set", () => {
    const archived = baseTicket({
      archivedAt: isoDate("2026-05-11T00:00:00.000Z")
    })
    const active = baseTicket()
    expect(matchesTicketQuery(archived, { archived: true }, viewer)).toBe(true)
    expect(matchesTicketQuery(active, { archived: true }, viewer)).toBe(false)
  })

  it("q matches on title case-insensitively", () => {
    const t = baseTicket({ title: "Hello world" })
    expect(matchesTicketQuery(t, { q: "HELLO" }, viewer)).toBe(true)
    expect(matchesTicketQuery(t, { q: "goodbye" }, viewer)).toBe(false)
  })

  it("q matches on id case-insensitively", () => {
    const t = baseTicket({ id: decodeTicketId("T-1"), title: "Something else" })
    expect(matchesTicketQuery(t, { q: "t-1" }, viewer)).toBe(true)
  })

  it.each([
    ["4", true],
    ["42", true],
    ["pp-4", true],
    ["2", false],
    ["21", false]
  ])("q matches an id from its start or its number's start: %s", (q, found) => {
    const t = baseTicket({ id: decodeTicketId("PP-421"), title: "Header" })
    expect(matchesTicketQuery(t, { q }, viewer)).toBe(found)
  })

  it("'mine' resolves to viewer id in assignee filter", () => {
    const t = baseTicket({ assignees: ["user-a"] })
    expect(matchesTicketQuery(t, { assignee: ["mine"] }, viewer)).toBe(true)
    expect(
      matchesTicketQuery(
        t,
        { assignee: ["mine"] },
        { ...viewer, id: userId("user-b") }
      )
    ).toBe(false)
  })

  it("a member's T3 Code counts as that member in the assignee filter", () => {
    const t = baseTicket({ assignees: ["agent:t3code:user-a"] })
    expect(matchesTicketQuery(t, { assignee: ["mine"] }, viewer)).toBe(true)
    expect(matchesFilter(t, { assignee: [userId("user-a")] })).toBe(true)
    expect(matchesFilter(t, { assignee: [userId("user-b")] })).toBe(false)
  })

  it("ANDs q and filter — both must match", () => {
    const ticket = baseTicket({ status: s("in_progress"), title: "hello" })
    const both: TicketFilter & Pick<TicketListQuery, "q"> = {
      status: [s("in_progress")],
      q: "hello"
    }
    expect(matchesTicketQuery(ticket, both, viewer)).toBe(true)

    expect(
      matchesTicketQuery(ticket, { status: [s("todo")], q: "hello" }, viewer)
    ).toBe(false)
    expect(
      matchesTicketQuery(
        ticket,
        { status: [s("in_progress")], q: "goodbye" },
        viewer
      )
    ).toBe(false)
  })

  it("q does not match across title/id boundary", () => {
    const t = baseTicket({ id: decodeTicketId("T-1"), title: "Hello world" })
    expect(matchesTicketQuery(t, { q: "world T" }, viewer)).toBe(false)
    expect(matchesTicketQuery(t, { q: "world t" }, viewer)).toBe(false)
  })

  it("whitespace-only q is a no-op", () => {
    const t = baseTicket({ title: "Hello world" })
    expect(matchesTicketQuery(t, { q: "   " }, viewer)).toBe(true)
    expect(matchesTicketQuery(t, { q: " " }, viewer)).toBe(true)
  })
})
