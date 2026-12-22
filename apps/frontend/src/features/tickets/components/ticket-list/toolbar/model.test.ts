import { expect, it } from "vitest"

import { queryHasActiveFilter } from "./model"

const sort = { key: "manual", dir: "asc" } as const

it("counts a due date filter as an active filter", () => {
  expect(queryHasActiveFilter({ sort, due: ["overdue"] })).toBe(true)
  expect(queryHasActiveFilter({ sort, due: [] })).toBe(false)
})
