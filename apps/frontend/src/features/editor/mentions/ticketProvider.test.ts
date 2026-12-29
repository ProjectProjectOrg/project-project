import { it } from "@effect/vitest"
import { TicketId, TicketListPage } from "@pp/shared"
import { makeTicket } from "@pp/shared/tickets/testing"
import * as Effect from "effect/Effect"
import * as Registry from "effect/reactivity/AtomRegistry"
import * as Schema from "effect/Schema"
import { expect, vi } from "vitest"

import { stubFetch, type FetchHandler } from "@/api/testFetch"

import { ticketProvider } from "./ticketProvider"

const fetchStub = stubFetch()
const encodePage = Schema.encodeSync(TicketListPage)

it.effect("deduplicates identical ticket mention searches", () =>
  Effect.acquireUseRelease(
    Effect.sync(() => Registry.make()),
    (registry) => {
      const fetch = vi.fn<FetchHandler>(() =>
        Promise.resolve(
          Response.json(
            encodePage({
              items: [
                {
                  orderKey: "a0",
                  ticket: makeTicket({
                    id: TicketId.make("WEB-1"),
                    title: "Native atom search"
                  })
                }
              ],
              nextCursor: "next"
            })
          )
        )
      )
      fetchStub.set(fetch)
      const provider = ticketProvider({ orgSlug: "acme", slug: "web" })
      const search = () =>
        provider
          .search("native", null)
          .pipe(Effect.provideService(Registry.AtomRegistry, registry))

      return Effect.gen(function* () {
        const [first, second] = yield* Effect.all([search(), search()], {
          concurrency: "unbounded"
        })
        expect(first).toEqual({
          items: [{ id: "WEB-1", label: "Native atom search" }],
          nextCursor: "next"
        })
        expect(second).toEqual(first)
        expect(fetch).toHaveBeenCalledOnce()
      })
    },
    (registry) => Effect.sync(() => registry.dispose())
  )
)

it.effect("puts the ticket whose key is the query first", () =>
  Effect.acquireUseRelease(
    Effect.sync(() => Registry.make()),
    (registry) => {
      fetchStub.set(() =>
        Promise.resolve(
          Response.json(
            encodePage({
              items: ["WEB-10", "WEB-1"].map((id, index) => ({
                orderKey: `a${index}`,
                ticket: makeTicket({ id: TicketId.make(id), title: id })
              })),
              nextCursor: null
            })
          )
        )
      )
      return Effect.gen(function* () {
        const page = yield* ticketProvider({ orgSlug: "acme", slug: "web" })
          .search("web-1", null)
          .pipe(Effect.provideService(Registry.AtomRegistry, registry))
        expect(page.items.map((item) => item.id)).toEqual(["WEB-1", "WEB-10"])
      })
    },
    (registry) => Effect.sync(() => registry.dispose())
  )
)
