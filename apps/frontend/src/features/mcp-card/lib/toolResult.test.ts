import * as Result from "effect/Result"
import { describe, expect, it } from "vitest"

import { CardView, decodeCardView } from "./cardView"
import { taskProgress, toolOutcome } from "./toolResult"

describe("toolOutcome", () => {
  it("reads search hits", () => {
    const hits = [
      {
        id: "AV-4",
        title: "Confirm completed tickets render",
        status: "done",
        type: "chore",
        match: { where: "title" }
      }
    ]
    const result = {
      isError: false,
      structuredContent: { items: hits }
    }
    const view = Result.getOrThrow(toolOutcome(result, decodeCardView))
    expect(CardView.$is("Search")(view) && view.hits).toEqual(hits)
  })
})

describe("taskProgress", () => {
  it("counts ticked and open checklist items across list markers", () => {
    const body = [
      "## Acceptance criteria",
      "- [x] Card renders",
      "  * [X] Nested and upper case",
      "+ [ ] Dark mode",
      "- not a task",
      "Inline - [x] does not count"
    ].join("\n")
    expect(taskProgress(body)).toEqual({ done: 2, total: 3 })
  })
})
