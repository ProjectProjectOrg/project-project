import * as AsyncResult from "effect/reactivity/AsyncResult"
import * as AtomRegistry from "effect/reactivity/AtomRegistry"
import { describe, expect, it, vi } from "vitest"

import { stubFetch, type FetchHandler } from "@/api/testFetch"

import { countsRequest, ticketCounts } from "./ticketCounts"

const fetchStub = stubFetch()

describe("ticketCounts", () => {
  it("reads the counts endpoint and shares structurally equal requests", async () => {
    const fetchSpy = vi.fn<FetchHandler>(() =>
      Promise.resolve(Response.json({ total: 3, byStatus: { todo: 3 } }))
    )
    fetchStub.set(fetchSpy)
    const a = countsRequest("acme", "web", {})
    const b = countsRequest("acme", "web", {})
    expect(ticketCounts(a)).toBe(ticketCounts(b))

    const registry = AtomRegistry.make()
    const view = ticketCounts(a)
    registry.mount(view)
    try {
      await vi.waitFor(() => {
        const result = registry.get(view)
        if (!AsyncResult.isSuccess(result)) throw new Error("not ready")
        expect(result.value.total).toBe(3)
      })
      expect(fetchSpy).toHaveBeenCalledTimes(1)
    } finally {
      registry.dispose()
    }
  })
})
