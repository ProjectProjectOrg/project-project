import * as Schema from "effect/Schema"
import { describe, expect, it } from "vitest"

import { Pagination } from "./Pagination"

describe("Pagination", () => {
  it("rejects limit below 1", () => {
    const decode = Schema.decodeUnknownExit(Pagination)
    const result = decode({ limit: 0 })
    expect(result._tag).toBe("Failure")
  })
})
