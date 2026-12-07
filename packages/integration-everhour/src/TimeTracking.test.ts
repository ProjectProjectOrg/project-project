import type { OrgEverhourConfig } from "@pp/shared"
import { describe, expect, it } from "vitest"

import * as TimeTracking from "./TimeTracking"

describe("timerComment", () => {
  it("appends the user's note", () => {
    expect(TimeTracking.timerComment("T-12", "Fix the thing", "pairing")).toBe(
      "T-12 — Fix the thing — pairing"
    )
  })

  it("falls back to the bare ticket id when there is no title", () => {
    expect(TimeTracking.timerComment("T-12", null)).toBe("T-12")
  })

  it("is just the note for ticket-less (sprint) entries", () => {
    expect(TimeTracking.timerComment(null, null, "sprint planning")).toBe(
      "sprint planning"
    )
    expect(TimeTracking.timerComment(null, null)).toBe("")
  })
})

describe("summariseAttribution", () => {
  const rows = [
    { everhourUserId: "u-1", seconds: 3600 },
    { everhourUserId: "u-2", seconds: 1800 },
    { everhourUserId: "u-1", seconds: 600 }
  ]

  it("totals all seconds and isolates the actor's seconds", () => {
    expect(TimeTracking.summariseAttribution(rows, "u-1")).toEqual({
      totalSeconds: 6000,
      userSeconds: 4200
    })
  })

  it("reports zero user seconds when the actor has no Everhour identity", () => {
    expect(TimeTracking.summariseAttribution(rows, null)).toEqual({
      totalSeconds: 6000,
      userSeconds: 0
    })
  })
})

describe("workTypeOptions", () => {
  it("sorts by order regardless of array order", () => {
    const config: OrgEverhourConfig = {
      workTypes: [
        { key: "b", label: "B", order: 2, isDefault: false },
        { key: "a", label: "A", order: 1, isDefault: true }
      ]
    }
    expect(TimeTracking.workTypeOptions(config).map((o) => o.key)).toEqual([
      "a",
      "b"
    ])
  })
})
