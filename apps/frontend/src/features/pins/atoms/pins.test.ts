import {
  DocId,
  Forbidden,
  PersonalViewId,
  PinOrderKey,
  PinTarget,
  SidebarPin,
  Slug,
  StatusSlug,
  TicketId,
  ViewDefinition
} from "@pp/shared"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import * as AtomRegistry from "effect/reactivity/AtomRegistry"
import * as Schema from "effect/Schema"
import { describe, expect, it, vi } from "vitest"

import { stubFetch } from "@/api/testFetch"

import {
  createPersonalView,
  pinDocToSidebar,
  pinItem,
  pinsFor,
  pinsRequest,
  unpinItem
} from "./pins"

const decodeDefinition = Schema.decodeSync(ViewDefinition)
const encodePins = Schema.encodeSync(Schema.Array(SidebarPin))
const encodePin = Schema.encodeSync(SidebarPin)
const fetchStub = stubFetch()
const req = pinsRequest("acme")

const web = Slug.make("web")

const ticketPin = (id: string, orderKey: string) =>
  SidebarPin.cases.ticket.make({
    projectSlug: web,
    ref: TicketId.make(id),
    orderKey: PinOrderKey.make(orderKey),
    ticket: {
      id: TicketId.make(id),
      title: `Ticket ${id}`,
      status: StatusSlug.make("todo"),
      archivedAt: null
    }
  })

const refs = (registry: AtomRegistry.AtomRegistry) => {
  const result = registry.get(pinsFor(req))
  if (!AsyncResult.isSuccess(result)) throw new Error("pins not loaded")
  return result.value.map((pin) => pin.ref)
}

const deferred = () => {
  let resolve!: (response: Response) => void
  const promise = new Promise<Response>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

const loaded = async (pins: ReadonlyArray<SidebarPin>) => {
  fetchStub.set(() => Promise.resolve(Response.json(encodePins(pins))))
  const registry = AtomRegistry.make()
  registry.mount(pinsFor(req))
  await vi.waitFor(() =>
    expect(registry.get(pinsFor(req))).toMatchObject({
      _tag: "Success",
      waiting: false
    })
  )
  return registry
}

describe("pinItem", () => {
  it("puts the pin on top of its project before the server answers and keeps it", async () => {
    const existing = ticketPin("WEB-1", "a0")
    const registry = await loaded([existing])
    const mutation = pinItem({ req, slug: "web" })
    registry.mount(mutation)
    try {
      const post = deferred()
      fetchStub.set(() => post.promise)
      const added = ticketPin("WEB-2", "Zz")
      const ref = TicketId.make("WEB-2")
      registry.set(mutation, {
        payload: PinTarget.cases.ticket.make({ ref }),
        prediction: {
          ticket: {
            id: ref,
            title: "Ticket WEB-2",
            status: StatusSlug.make("todo"),
            archivedAt: null
          }
        }
      })
      expect(refs(registry)).toEqual(["WEB-2", "WEB-1"])

      fetchStub.set(() =>
        Promise.resolve(Response.json(encodePins([added, existing])))
      )
      post.resolve(Response.json(encodePin(added)))
      await vi.waitFor(() => expect(registry.get(mutation).waiting).toBe(false))
      expect(refs(registry)).toEqual(["WEB-2", "WEB-1"])
    } finally {
      registry.dispose()
    }
  })
})

describe("createPersonalView", () => {
  it("puts the new view on top of its project before the server answers", async () => {
    const registry = await loaded([ticketPin("WEB-1", "a0")])
    const mutation = createPersonalView({ req, slug: "web" })
    registry.mount(mutation)
    try {
      fetchStub.set(() => new Promise<Response>(() => {}))
      const id = PersonalViewId.make("8354b35c-fcbd-4ea2-b4ab-b43ed48b7e80")
      registry.set(mutation, {
        id,
        ...decodeDefinition({
          name: "Mine",
          settings: {
            opens: "backlog",
            layout: "list",
            grouping: "status",
            filter: {},
            sort: { key: "manual", dir: "asc" }
          }
        })
      })
      expect(refs(registry)).toEqual([id, "WEB-1"])
    } finally {
      registry.dispose()
    }
  })
})

describe("unpinItem", () => {
  it("drops the row at once and brings it back when the server refuses", async () => {
    const pin = ticketPin("WEB-1", "a0")
    const registry = await loaded([pin])
    const mutation = unpinItem({
      req,
      slug: "web",
      kind: "ticket",
      ref: "WEB-1"
    })
    registry.mount(mutation)
    try {
      const del = deferred()
      fetchStub.set(() => del.promise)
      registry.set(mutation, undefined)
      expect(refs(registry)).toEqual([])

      fetchStub.set(() => Promise.resolve(Response.json(encodePins([pin]))))
      del.resolve(Response.json(new Forbidden(), { status: 403 }))
      await vi.waitFor(() =>
        expect(AsyncResult.isFailure(registry.get(mutation))).toBe(true)
      )
      expect(refs(registry)).toEqual(["WEB-1"])
    } finally {
      registry.dispose()
    }
  })
})

describe("pinDocToSidebar", () => {
  const id = DocId.make("handbook")
  const doc = { title: "Handbook", space: { kind: "general" } } as const

  it("pins a doc outside any project at once, through the organization", async () => {
    const registry = await loaded([ticketPin("WEB-1", "a0")])
    const mutation = pinDocToSidebar({ req, id })
    registry.mount(mutation)
    try {
      const requested: Array<string> = []
      fetchStub.set((input, init) => {
        const { method, url } = new Request(
          new URL(
            input instanceof Request ? input.url : String(input),
            "http://localhost"
          ),
          init
        )
        requested.push(`${method} ${new URL(url).pathname}`)
        return new Promise<Response>(() => {})
      })
      registry.set(mutation, doc)
      expect(refs(registry)).toEqual(["handbook", "WEB-1"])
      await vi.waitFor(() =>
        expect(requested).toEqual(["PUT /api/orgs/acme/pins/docs/handbook"])
      )
    } finally {
      registry.dispose()
    }
  })
})
