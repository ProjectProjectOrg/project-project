import { SharedView, ViewDefinition, ViewKey, ViewOrderKey } from "@pp/shared"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import * as AtomRegistry from "effect/reactivity/AtomRegistry"
import * as Schema from "effect/Schema"
import { describe, expect, it, vi } from "vitest"

import { stubFetch } from "@/api/testFetch"

import { createSharedView, viewsFor, viewsRequest } from "./views"

const encodeViews = Schema.encodeSync(Schema.Array(SharedView))
const decodeView = Schema.decodeSync(SharedView)
const decodeDefinition = Schema.decodeSync(ViewDefinition)
const fetchStub = stubFetch()
const req = viewsRequest("acme", "web")
const settings = {
  opens: "backlog",
  layout: "list",
  grouping: "status",
  filter: {},
  sort: { key: "manual", dir: "asc" }
} as const

describe("createSharedView", () => {
  it("lists the new view under its predicted key before the server answers", async () => {
    const existing = decodeView({
      key: "bugs",
      orderKey: "a0",
      name: "Bugs",
      settings
    })
    fetchStub.set(() => Promise.resolve(Response.json(encodeViews([existing]))))
    const registry = AtomRegistry.make()
    registry.mount(viewsFor(req))
    await vi.waitFor(() =>
      expect(registry.get(viewsFor(req))).toMatchObject({ _tag: "Success" })
    )
    const mutation = createSharedView(req)
    registry.mount(mutation)
    try {
      fetchStub.set(() => new Promise<Response>(() => {}))
      registry.set(mutation, {
        payload: decodeDefinition({ name: "Mine", settings }),
        prediction: {
          key: ViewKey.make("mine"),
          orderKey: ViewOrderKey.make("a1")
        }
      })
      const views = registry.get(viewsFor(req))
      expect(
        AsyncResult.isSuccess(views) && views.value.map((view) => view.key)
      ).toEqual(["bugs", "mine"])
    } finally {
      registry.dispose()
    }
  })
})
