import { TypeKey } from "@pp/shared"
import * as DateTime from "effect/DateTime"
import * as Schema from "effect/Schema"
import { describe, expect, it } from "vitest"

import { UserId } from "../auth/User"
import { StatusSlug } from "../statuses/Status"
import { TagName } from "../tags/Tag"
import { makeTicket } from "../tickets/testing"
import type { Ticket } from "../tickets/Ticket"
import { TicketId } from "../tickets/Ticket"
import {
  matchesTicketFilter,
  matchesTicketQuery,
  type MatchableTicket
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
          matchesTicketFilter(t, { estimate }, undefined, "points")
        )
      ).toEqual(expected)
    }
  })

  it("undefined filter matches everything", () => {
    expect(matchesTicketFilter(baseTicket(), undefined)).toBe(true)
  })

  it("empty filter object matches everything", () => {
    expect(matchesTicketFilter(baseTicket(), {})).toBe(true)
  })

  it("status filter ORs across entries", () => {
    const t = baseTicket({ status: s("in_progress") })
    const f: TicketFilter = { status: [s("in_progress"), s("done")] }
    expect(matchesTicketFilter(t, f)).toBe(true)
    expect(matchesTicketFilter(baseTicket({ status: s("todo") }), f)).toBe(
      false
    )
  })

  it("empty status array matches nothing", () => {
    expect(matchesTicketFilter(baseTicket(), { status: [] })).toBe(false)
  })

  it("type filter ORs across entries", () => {
    const f: TicketFilter = { type: [TypeKey.make("bug")] }
    expect(
      matchesTicketFilter(baseTicket({ type: TypeKey.make("bug") }), f)
    ).toBe(true)
    expect(
      matchesTicketFilter(baseTicket({ type: TypeKey.make("feat") }), f)
    ).toBe(false)
  })

  it("type filter matches custom keys and tickets without a type", () => {
    const custom = baseTicket({ type: TypeKey.make("incident-lite") })
    const untyped = baseTicket({ type: null })
    expect(
      matchesTicketFilter(custom, { type: [TypeKey.make("incident-lite")] })
    ).toBe(true)
    expect(matchesTicketFilter(custom, { type: ["none"] })).toBe(false)
    expect(matchesTicketFilter(untyped, { type: ["none"] })).toBe(true)
    expect(
      matchesTicketFilter(untyped, {
        type: [TypeKey.make("incident-lite"), "none"]
      })
    ).toBe(true)
  })

  it("excludeType leaves out listed types and keeps every other ticket", () => {
    const custom = baseTicket({ type: TypeKey.make("incident-lite") })
    const untyped = baseTicket({ type: null })
    const epic = baseTicket({ type: TypeKey.make("epic") })
    const noEpics: TicketFilter = { excludeType: [TypeKey.make("epic")] }
    expect(matchesTicketFilter(custom, noEpics)).toBe(true)
    expect(matchesTicketFilter(untyped, noEpics)).toBe(true)
    expect(matchesTicketFilter(epic, noEpics)).toBe(false)
    expect(matchesTicketFilter(untyped, { excludeType: ["none"] })).toBe(false)
    expect(matchesTicketFilter(epic, { excludeType: [] })).toBe(true)
    expect(
      matchesTicketFilter(epic, {
        type: [TypeKey.make("epic"), "none"],
        excludeType: [TypeKey.make("epic")]
      })
    ).toBe(false)
    expect(
      matchesTicketFilter(untyped, {
        type: [TypeKey.make("epic"), "none"],
        excludeType: [TypeKey.make("epic")]
      })
    ).toBe(true)
  })

  it("assignee: unassigned entry matches unassigned tickets", () => {
    const t = baseTicket({ assignees: [] })
    expect(matchesTicketFilter(t, { assignee: ["unassigned"] })).toBe(true)
    expect(matchesTicketFilter(t, { assignee: [userId("alice")] })).toBe(false)
  })

  it("assignee mix matches union of unassigned + named", () => {
    const f: TicketFilter = {
      assignee: ["unassigned", userId("alice")]
    }
    expect(matchesTicketFilter(baseTicket({ assignees: [] }), f)).toBe(true)
    expect(matchesTicketFilter(baseTicket({ assignees: ["alice"] }), f)).toBe(
      true
    )
    expect(matchesTicketFilter(baseTicket({ assignees: ["bob"] }), f)).toBe(
      false
    )
  })

  it("tags filter ORs across entries (any tag in common wins)", () => {
    const t = baseTicket({
      tags: [decodeTagName("bug"), decodeTagName("perf")]
    })
    expect(matchesTicketFilter(t, { tags: [decodeTagName("bug")] })).toBe(true)
    expect(matchesTicketFilter(t, { tags: [decodeTagName("ui")] })).toBe(false)
  })

  it("hasBranch true requires non-null branch", () => {
    expect(
      matchesTicketFilter(baseTicket({ branch: "feat/x" }), { hasBranch: true })
    ).toBe(true)
    expect(
      matchesTicketFilter(baseTicket({ branch: null }), { hasBranch: true })
    ).toBe(false)
  })

  it("hasBranch false requires null branch", () => {
    expect(
      matchesTicketFilter(baseTicket({ branch: null }), { hasBranch: false })
    ).toBe(true)
    expect(
      matchesTicketFilter(baseTicket({ branch: "feat/x" }), {
        hasBranch: false
      })
    ).toBe(false)
  })

  it("hasPr mirrors hasBranch against pr", () => {
    expect(matchesTicketFilter(baseTicket({ pr: 7 }), { hasPr: true })).toBe(
      true
    )
    expect(matchesTicketFilter(baseTicket({ pr: null }), { hasPr: true })).toBe(
      false
    )
  })

  it("flagged filter matches on whether the ticket has a flag", () => {
    const flagged = baseTicket({
      flag: { by: "user-1", at: isoDate("2026-11-12T09:00:00Z") }
    })
    const plain = baseTicket()
    expect(
      [flagged, plain].map((t) => matchesTicketFilter(t, { flagged: true }))
    ).toEqual([true, false])
    expect(
      [flagged, plain].map((t) => matchesTicketFilter(t, { flagged: false }))
    ).toEqual([false, true])
  })

  it("updatedAfter is strict greater-than", () => {
    const t = baseTicket({ updatedAt: isoDate("2026-05-10T00:00:00.000Z") })
    expect(
      matchesTicketFilter(t, {
        updatedAfter: isoDate("2026-05-09T00:00:00.000Z")
      })
    ).toBe(true)
    expect(
      matchesTicketFilter(t, {
        updatedAfter: isoDate("2026-05-10T00:00:00.000Z")
      })
    ).toBe(false)
    expect(
      matchesTicketFilter(t, {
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
      matchesTicketFilter(t, {
        status: [s("in_progress")],
        type: [TypeKey.make("bug")]
      })
    ).toBe(true)
    expect(
      matchesTicketFilter(t, {
        status: [s("in_progress")],
        type: [TypeKey.make("feat")]
      })
    ).toBe(false)
  })
})

describe("matchesTicketQuery", () => {
  it("empty query matches everything", () => {
    expect(matchesTicketQuery(baseTicket(), {}, userId("user-a"), "off")).toBe(
      true
    )
  })

  it("hides archived tickets by default", () => {
    const archived = baseTicket({
      archivedAt: isoDate("2026-05-11T00:00:00.000Z")
    })
    expect(matchesTicketQuery(archived, {}, userId("user-a"), "off")).toBe(
      false
    )
    expect(matchesTicketQuery(baseTicket(), {}, userId("user-a"), "off")).toBe(
      true
    )
  })

  it("shows only archived tickets when archived filter is set", () => {
    const archived = baseTicket({
      archivedAt: isoDate("2026-05-11T00:00:00.000Z")
    })
    const active = baseTicket()
    expect(
      matchesTicketQuery(archived, { archived: true }, userId("user-a"), "off")
    ).toBe(true)
    expect(
      matchesTicketQuery(active, { archived: true }, userId("user-a"), "off")
    ).toBe(false)
  })

  it("q matches on title case-insensitively", () => {
    const t = baseTicket({ title: "Hello world" })
    expect(matchesTicketQuery(t, { q: "HELLO" }, userId("user-a"), "off")).toBe(
      true
    )
    expect(
      matchesTicketQuery(t, { q: "goodbye" }, userId("user-a"), "off")
    ).toBe(false)
  })

  it("q matches on id case-insensitively", () => {
    const t = baseTicket({ id: decodeTicketId("T-1"), title: "Something else" })
    expect(matchesTicketQuery(t, { q: "t-1" }, userId("user-a"), "off")).toBe(
      true
    )
  })

  it("'mine' resolves to viewer id in assignee filter", () => {
    const t = baseTicket({ assignees: ["user-a"] })
    expect(
      matchesTicketQuery(t, { assignee: ["mine"] }, userId("user-a"), "off")
    ).toBe(true)
    expect(
      matchesTicketQuery(t, { assignee: ["mine"] }, userId("user-b"), "off")
    ).toBe(false)
  })

  it("a member's T3 Code counts as that member in the assignee filter", () => {
    const t = baseTicket({ assignees: ["agent:t3code:user-a"] })
    expect(
      matchesTicketQuery(t, { assignee: ["mine"] }, userId("user-a"), "off")
    ).toBe(true)
    expect(matchesTicketFilter(t, { assignee: [userId("user-a")] })).toBe(true)
    expect(matchesTicketFilter(t, { assignee: [userId("user-b")] })).toBe(false)
  })

  it("unassigned assignee selector matches tickets without assignees", () => {
    const unassigned = baseTicket({ assignees: [] })
    const assigned = baseTicket({ assignees: ["user-a"] })
    expect(
      matchesTicketQuery(
        unassigned,
        { assignee: ["unassigned"] },
        userId("user-a"),
        "off"
      )
    ).toBe(true)
    expect(
      matchesTicketQuery(
        assigned,
        { assignee: ["unassigned"] },
        userId("user-a"),
        "off"
      )
    ).toBe(false)
  })

  it("ANDs q and filter — both must match", () => {
    const ticket = baseTicket({ status: s("in_progress"), title: "hello" })
    const both: TicketFilter & Pick<TicketListQuery, "q"> = {
      status: [s("in_progress")],
      q: "hello"
    }
    expect(matchesTicketQuery(ticket, both, userId("user-a"), "off")).toBe(true)

    expect(
      matchesTicketQuery(
        ticket,
        { status: [s("todo")], q: "hello" },
        userId("user-a"),
        "off"
      )
    ).toBe(false)
    expect(
      matchesTicketQuery(
        ticket,
        { status: [s("in_progress")], q: "goodbye" },
        userId("user-a"),
        "off"
      )
    ).toBe(false)
  })

  it("q does not match across title/id boundary", () => {
    const t = baseTicket({ id: decodeTicketId("T-1"), title: "Hello world" })
    expect(
      matchesTicketQuery(t, { q: "world T" }, userId("user-a"), "off")
    ).toBe(false)
    expect(
      matchesTicketQuery(t, { q: "world t" }, userId("user-a"), "off")
    ).toBe(false)
  })

  it("whitespace-only q is a no-op", () => {
    const t = baseTicket({ title: "Hello world" })
    expect(matchesTicketQuery(t, { q: "   " }, userId("user-a"), "off")).toBe(
      true
    )
    expect(matchesTicketQuery(t, { q: " " }, userId("user-a"), "off")).toBe(
      true
    )
  })

  it("accepts a MatchableTicket without ticket-only fields", () => {
    const predicted: MatchableTicket = {
      id: "",
      title: "new ticket",
      status: s("todo"),
      type: TypeKey.make("feat"),
      tags: [],
      branch: null,
      pr: null,
      prState: null,
      assignees: [],
      estimate: null,
      flag: null,
      archivedAt: null,
      updatedAt: isoDate("2026-05-10T00:00:00.000Z")
    }
    expect(
      matchesTicketQuery(
        predicted,
        { status: [s("todo")] },
        userId("user-a"),
        "off"
      )
    ).toBe(true)
    expect(
      matchesTicketQuery(
        predicted,
        { status: [s("done")] },
        userId("user-a"),
        "off"
      )
    ).toBe(false)
    expect(
      matchesTicketQuery(predicted, { q: "anything" }, userId("user-a"), "off")
    ).toBe(false)
  })
})
