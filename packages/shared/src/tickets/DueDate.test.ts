import * as Schema from "effect/Schema"
import { describe, expect, it } from "vitest"

import { DueDate } from "./DueDate"

const isDueDate = Schema.is(DueDate)

describe("DueDate", () => {
  it.each(["2027-02-12", "2028-02-29"])("accepts %s", (value) => {
    expect(isDueDate(value)).toBe(true)
  })

  it.each([
    "2027-02-30",
    "2027-02-29",
    "2027-13-01",
    "0000-01-01",
    "2027-2-1",
    "2027-02-12T00:00:00Z"
  ])("refuses %s", (value) => {
    expect(isDueDate(value)).toBe(false)
  })
})
