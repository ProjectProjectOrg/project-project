import { TicketId, TicketUpdateResult } from "@pp/shared"
import { makeTicketDetail } from "@pp/shared/tickets/testing"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import * as AtomRegistry from "effect/reactivity/AtomRegistry"
import * as Schema from "effect/Schema"
import { describe, expect, it, vi } from "vitest"

import { stubFetch } from "@/api/testFetch"

import {
  descriptionHistoryRequest,
  ticketDescriptionHistory
} from "./ticketDescriptionHistory"
import { ticketRequest, updateTicketDetail } from "./ticketDetail"

const encodeUpdateResult = Schema.encodeSync(TicketUpdateResult)

const fetchStub = stubFetch()
const ticketId = Schema.decodeSync(TicketId)("T-1")
const req = descriptionHistoryRequest("acme", "web", ticketId)
const ticket = makeTicketDetail()

const revision = (id: string) => ({
  id,
  occurredAt: "2026-12-01T09:00:00.000Z",
  actor: { kind: "system", source: "automation" },
  fromHash: null,
  toHash: null,
  available: false
})

const revisionIds = (registry: AtomRegistry.AtomRegistry) => {
  const result = registry.get(ticketDescriptionHistory(req))
  return AsyncResult.isSuccess(result)
    ? result.value.items.map((item) => item.id)
    : null
}

describe("ticketDescriptionHistory", () => {
  it("refetches after the description is saved", async () => {
    let edits = 0
    fetchStub.set((input, init) => {
      if (init?.method === "PATCH") {
        edits += 1
        return Promise.resolve(
          Response.json(
            encodeUpdateResult({
              ticket: { ...ticket, body: "Restored" },
              orderKey: null
            })
          )
        )
      }
      const url = new URL(
        input instanceof Request ? input.url : String(input),
        "http://localhost"
      )
      if (!url.pathname.endsWith("/description-history"))
        return Promise.resolve(Response.json({}, { status: 404 }))
      return Promise.resolve(
        Response.json({
          items: Array.from({ length: edits + 1 }, (_, index) =>
            revision(`edit-${index}`)
          )
        })
      )
    })
    const registry = AtomRegistry.make()
    const update = updateTicketDetail(ticketRequest("acme", "web", ticketId))
    registry.mount(ticketDescriptionHistory(req))
    registry.mount(update)
    try {
      await vi.waitFor(() => expect(revisionIds(registry)).toEqual(["edit-0"]))
      registry.set(update, { body: "Restored" })
      await vi.waitFor(() =>
        expect(revisionIds(registry)).toEqual(["edit-0", "edit-1"])
      )
    } finally {
      registry.dispose()
    }
  })
})
