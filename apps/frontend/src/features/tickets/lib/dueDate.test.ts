import { StatusSlug } from "@pp/shared"
import * as DateTime from "effect/DateTime"
import { describe, expect, it } from "vitest"

import { describeDue, type DueTicket } from "./dueDate"

const now = {
  today: "2027-02-12",
  finished: new Set(["done", "wont_do"])
}

const ticket = (overrides: Partial<DueTicket> = {}) => ({
  due: "2027-02-11",
  status: StatusSlug.make("todo"),
  archivedAt: null,
  ...overrides
})

describe("describeDue", () => {
  it.each([
    ["the day before", ticket(), true],
    ["today", ticket({ due: "2027-02-12" }), false],
    ["finished", ticket({ status: StatusSlug.make("wont_do") }), false],
    [
      "archived",
      ticket({
        archivedAt: DateTime.toDate(DateTime.makeUnsafe("2027-01-01T00:00:00Z"))
      }),
      false
    ]
  ])("overdue: %s", (_name, subject, overdue) => {
    expect(describeDue(subject, now)?.overdue).toBe(overdue)
  })

  it("shows nothing without a date, and the year when it isn't this one", () => {
    expect(describeDue(ticket({ due: null }), now)).toBeNull()
    expect(describeDue(ticket(), now)?.date).toBe("11 Feb")
    expect(describeDue(ticket({ due: "2028-01-05" }), now)?.date).toBe(
      "5 Jan 2028"
    )
  })
})
