// @vitest-environment jsdom
import { describe, expect, it } from "vitest"

import { staleUploadIds } from "./stale-uploads"

describe("staleUploadIds", () => {
  it("reports only the removed uploads when several are in flight", () => {
    expect(staleUploadIds(["a", "b", "c"], new Set(["b"]))).toEqual(["a", "c"])
  })

  it("accepts a map's key iterator without materialising it first", () => {
    const inFlight = new Map([
      ["a", 1],
      ["b", 2]
    ])
    expect(staleUploadIds(inFlight.keys(), new Set(["a"]))).toEqual(["b"])
  })
})
