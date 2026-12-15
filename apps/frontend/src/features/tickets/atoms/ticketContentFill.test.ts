import {
  TicketContent,
  TicketContentLine,
  TicketDetail,
  TicketId,
  TicketListPage
} from "@pp/shared"
import { makeTicketDetail } from "@pp/shared/tickets/testing"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import * as AtomRegistry from "effect/reactivity/AtomRegistry"
import * as Reactivity from "effect/reactivity/Reactivity"
import * as Schema from "effect/Schema"
import { beforeAll, expect, it, vi } from "vitest"

import { Api } from "@/api/Api"
import { Keys, projectScope, type ReactivityKey } from "@/api/keys"
import { stubFetch } from "@/api/testFetch"
import { fireMutation } from "@/api/viewMutation"

import { childTickets, childTicketsRequest } from "./childTickets"
import {
  fillTicketChildren,
  fillTicketContent,
  fillTicketWindow,
  hasAllChildrenInMemory
} from "./ticketContentFill"
import { ticketDetail, ticketRequest } from "./ticketDetail"

const ticket = makeTicketDetail()
const encodeLines = Schema.encodeSync(Schema.Array(TicketContentLine))
const encodeDetail = Schema.encodeSync(TicketDetail)
const encodePage = Schema.encodeSync(TicketListPage)
const fetchStub = stubFetch()

beforeAll(() => {
  vi.stubGlobal("window", new EventTarget())
  vi.stubGlobal("document", { visibilityState: "visible" })
})

it("shows a filled ticket as loaded on its first read", async () => {
  const requests: Array<string> = []
  fetchStub.set((input, init) => {
    requests.push(`${init?.method ?? "GET"} ${new Request(input).url}`)
    return Promise.resolve(
      Response.json(
        encodeLines([
          TicketContentLine.cases.Found.make({
            id: ticket.id,
            content: TicketContent.cases.Detail.make({ value: ticket })
          })
        ])
      )
    )
  })
  const registry = AtomRegistry.make()
  fillTicketContent(registry, { orgSlug: "acme", slug: "web" }, [ticket.id])
  await vi.waitFor(() => expect(registry.preloadedSerializable.size).toBe(1))
  expect(requests).toEqual([
    "POST http://localhost/api/orgs/acme/projects/web/tickets/content"
  ])
  const view = ticketDetail(ticketRequest("acme", "web", ticket.id))
  registry.mount(view)
  expect(registry.get(view)).toEqual(
    expect.objectContaining({
      _tag: "Success",
      waiting: false,
      value: ticket
    })
  )
  registry.dispose()
})

it("fills the far window only when the near window has a gap", async () => {
  const bodies: Array<unknown> = []
  fetchStub.set(async (input, init) => {
    bodies.push(await new Request(input, init).json())
    return Response.json(encodeLines([]))
  })
  const registry = AtomRegistry.make()
  const params = { orgSlug: "acme", slug: "window" }
  const near = [TicketId.make("T-1"), TicketId.make("T-2")]
  const far = [...near, TicketId.make("T-3")]
  fillTicketWindow(registry, params, near, far)
  fillTicketWindow(registry, params, near, far)
  await vi.waitFor(() => expect(bodies).toHaveLength(1))
  expect(bodies[0]).toMatchObject({ ids: ["T-1", "T-2", "T-3"] })
  registry.dispose()
})

it("refreshes only the named preload", async () => {
  const far = makeTicketDetail({ id: TicketId.make("T-900") })
  const bodies: Array<string> = []
  let title = "before"
  fetchStub.set(async (input, init) => {
    const body = await new Request(input, init).text()
    bodies.push(body)
    return Response.json(
      encodeLines(
        [ticket, far].flatMap((found) =>
          body.includes(`"${found.id}"`)
            ? [
                TicketContentLine.cases.Found.make({
                  id: found.id,
                  content: TicketContent.cases.Detail.make({
                    value: { ...found, title }
                  })
                })
              ]
            : []
        )
      )
    )
  })
  const registry = AtomRegistry.make()
  const params = { orgSlug: "acme", slug: "edited" }
  fillTicketWindow(registry, params, [ticket.id], [ticket.id, far.id])
  await vi.waitFor(() => expect(registry.preloadedSerializable.size).toBe(2))
  bodies.length = 0
  title = "after"
  await fireMutation(
    registry,
    Api.runtime.fn(() =>
      Reactivity.invalidate([
        Keys.ticket(projectScope("acme", "edited"), ticket.id)
      ])
    ),
    undefined
  )
  await vi.waitFor(() =>
    expect(JSON.stringify([...registry.preloadedSerializable])).toContain(
      "after"
    )
  )
  expect(bodies).toHaveLength(1)
  expect(JSON.parse(bodies[0])).toMatchObject({ ids: [ticket.id] })
  expect(registry.preloadedSerializable.size).toBe(2)
  const view = ticketDetail(ticketRequest("acme", "edited", ticket.id))
  registry.mount(view)
  expect(registry.get(view)).toMatchObject({ value: { title: "after" } })
  registry.dispose()
})

const detailLine = (title: string) =>
  encodeLines([
    TicketContentLine.cases.Found.make({
      id: ticket.id,
      content: TicketContent.cases.Detail.make({ value: { ...ticket, title } })
    })
  ])

const invalidate = (registry: AtomRegistry.AtomRegistry, key: ReactivityKey) =>
  fireMutation(
    registry,
    Api.runtime.fn(() => Reactivity.invalidate([key])),
    undefined
  )

it("shows the edit on a ticket opened while its preload refills", async () => {
  let fills = 0
  const refills: Array<(response: Response) => void> = []
  fetchStub.set((_, init) => {
    if (init?.method !== "POST")
      return Promise.resolve(
        Response.json(encodeDetail({ ...ticket, title: "after" }))
      )
    fills += 1
    return fills === 1
      ? Promise.resolve(Response.json(detailLine("before")))
      : new Promise<Response>((resolve) => refills.push(resolve))
  })
  const registry = AtomRegistry.make()
  const params = { orgSlug: "acme", slug: "refilling" }
  fillTicketWindow(registry, params, [ticket.id], [ticket.id])
  await vi.waitFor(() => expect(registry.preloadedSerializable.size).toBe(1))
  await invalidate(
    registry,
    Keys.ticket(projectScope("acme", "refilling"), ticket.id)
  )
  await vi.waitFor(() => expect(refills).toHaveLength(1))
  const view = ticketDetail(ticketRequest("acme", "refilling", ticket.id))
  registry.mount(view)
  await vi.waitFor(() =>
    expect(registry.get(view)).toMatchObject({
      waiting: false,
      value: { title: "after" }
    })
  )
  registry.dispose()
})

it("shows the edit on a ticket opened after its first fill raced the edit", async () => {
  const fills: Array<(response: Response) => void> = []
  fetchStub.set((_, init) =>
    init?.method === "POST"
      ? new Promise<Response>((resolve) => fills.push(resolve))
      : Promise.resolve(
          Response.json(encodeDetail({ ...ticket, title: "after" }))
        )
  )
  const registry = AtomRegistry.make()
  fillTicketContent(registry, { orgSlug: "acme", slug: "racing" }, [ticket.id])
  await vi.waitFor(() => expect(fills).toHaveLength(1))
  await invalidate(
    registry,
    Keys.ticket(projectScope("acme", "racing"), ticket.id)
  )
  fills[0]?.(Response.json(detailLine("before")))
  await vi.waitFor(() => expect(registry.preloadedSerializable.size).toBe(1))
  const view = ticketDetail(ticketRequest("acme", "racing", ticket.id))
  registry.mount(view)
  await vi.waitFor(() =>
    expect(registry.get(view)).toMatchObject({
      waiting: false,
      value: { title: "after" }
    })
  )
  registry.dispose()
})

it("never shows a preloaded body from before an org library change", async () => {
  let title = "before"
  fetchStub.set((_, init) =>
    Promise.resolve(
      Response.json(
        init?.method === "POST"
          ? detailLine(title)
          : encodeDetail({ ...ticket, title })
      )
    )
  )
  const registry = AtomRegistry.make()
  fillTicketContent(registry, { orgSlug: "acme", slug: "library" }, [ticket.id])
  await vi.waitFor(() => expect(registry.preloadedSerializable.size).toBe(1))
  title = "after"
  await invalidate(registry, Keys.orgLibrary("acme"))
  const titles: Array<string> = []
  registry.subscribe(
    ticketDetail(ticketRequest("acme", "library", ticket.id)),
    (result) => {
      if (AsyncResult.isSuccess(result)) titles.push(result.value.title)
    },
    { immediate: true }
  )
  await vi.waitFor(() => expect(titles).toContain("after"))
  expect(titles).not.toContain("before")
  registry.dispose()
})

it("batches expanded board sub-tickets into one request without revalidating on mount", async () => {
  const requests: Array<{ method: string; url: string; body: string }> = []
  const child = makeTicketDetail({
    id: TicketId.make("T-201"),
    title: "Sub-ticket"
  })
  fetchStub.set(async (input, init) => {
    const req = new Request(input, init)
    const body = req.method === "POST" ? await req.text() : ""
    requests.push({ method: req.method, url: req.url, body })
    return Response.json(
      encodeLines([
        TicketContentLine.cases.Found.make({
          id: TicketId.make("T-10"),
          content: TicketContent.cases.Children.make({
            value: {
              items: [{ ticket: child, orderKey: "a0" }],
              nextCursor: null
            }
          })
        }),
        TicketContentLine.cases.Found.make({
          id: TicketId.make("T-11"),
          content: TicketContent.cases.Children.make({
            value: { items: [], nextCursor: null }
          })
        })
      ])
    )
  })
  const registry = AtomRegistry.make()
  const params = { orgSlug: "acme", slug: "children" }
  await fillTicketChildren(registry, params, [
    TicketId.make("T-10"),
    TicketId.make("T-11")
  ])
  expect(requests).toHaveLength(1)
  expect(JSON.parse(requests[0].body)).toEqual({
    ids: ["T-10", "T-11"],
    kinds: ["Children"]
  })
  const view = childTickets(
    childTicketsRequest("acme", "children", TicketId.make("T-10"))
  )
  registry.mount(view)
  expect(registry.get(view)).toMatchObject({
    _tag: "Success",
    waiting: false,
    value: [
      expect.objectContaining({
        ticket: expect.objectContaining({ id: "T-201" })
      })
    ]
  })
  expect(requests).toHaveLength(1)
  registry.dispose()
})

const sub = (id: string) => ({
  ticket: makeTicketDetail({ id: TicketId.make(id), title: id }),
  orderKey: id
})

it("lets a newer fill replace preloaded sub-tickets nobody has read yet", async () => {
  const responses = [[sub("T-301")], [sub("T-301"), sub("T-302")]]
  let requests = 0
  fetchStub.set(async () => {
    const items = responses[Math.min(requests, 1)]
    requests++
    return Response.json(
      encodeLines([
        TicketContentLine.cases.Found.make({
          id: TicketId.make("T-30"),
          content: TicketContent.cases.Children.make({
            value: { items, nextCursor: null }
          })
        })
      ])
    )
  })
  const registry = AtomRegistry.make()
  const params = { orgSlug: "acme", slug: "fresh" }
  await fillTicketChildren(registry, params, [TicketId.make("T-30")])
  const first = [...registry.preloadedSerializable.values()]
  fillTicketContent(registry, params, [TicketId.make("T-30")])
  await vi.waitFor(() =>
    expect([...registry.preloadedSerializable.values()]).not.toEqual(first)
  )
  const view = childTickets(
    childTicketsRequest("acme", "fresh", TicketId.make("T-30"))
  )
  registry.mount(view)
  await vi.waitFor(() =>
    expect(registry.get(view)).toMatchObject({
      _tag: "Success",
      value: [
        expect.objectContaining({
          ticket: expect.objectContaining({ id: "T-301" })
        }),
        expect.objectContaining({
          ticket: expect.objectContaining({ id: "T-302" })
        })
      ]
    })
  )
  registry.dispose()
})

it("does not count sub-tickets as loaded while a card's own request is out", () => {
  fetchStub.set(() => new Promise<Response>(() => {}))
  const registry = AtomRegistry.make()
  const id = TicketId.make("T-40")
  registry.mount(childTickets(childTicketsRequest("acme", "waiting", id)))
  expect(
    hasAllChildrenInMemory(registry, { orgSlug: "acme", slug: "waiting" }, [id])
  ).toBe(false)
  registry.dispose()
})

it("keeps sub-tickets whose parent changed while they loaded, but refetches them on read", async () => {
  const fills: Array<(response: Response) => void> = []
  fetchStub.set(() => new Promise<Response>((resolve) => fills.push(resolve)))
  const registry = AtomRegistry.make()
  const parent = TicketId.make("T-60")
  const loaded = fillTicketChildren(
    registry,
    { orgSlug: "acme", slug: "raced" },
    [parent]
  )
  await vi.waitFor(() => expect(fills).toHaveLength(1))
  await invalidate(registry, Keys.ticket(projectScope("acme", "raced"), parent))
  fills[0]?.(
    Response.json(
      encodeLines([
        TicketContentLine.cases.Found.make({
          id: parent,
          content: TicketContent.cases.Children.make({
            value: { items: [], nextCursor: null }
          })
        })
      ])
    )
  )
  await loaded
  expect(
    hasAllChildrenInMemory(registry, { orgSlug: "acme", slug: "raced" }, [
      parent
    ])
  ).toBe(true)
  const view = childTickets(childTicketsRequest("acme", "raced", parent))
  registry.mount(view)
  await vi.waitFor(() => expect(fills).toHaveLength(2))
  registry.dispose()
})

it("loads a parent's later sub-ticket pages before its batch settles", async () => {
  const requests: Array<string> = []
  fetchStub.set((input, init) => {
    const req = new Request(input, init)
    const cursor = new URL(req.url).searchParams.get("cursor")
    requests.push(cursor === null ? req.method : `${req.method} ${cursor}`)
    return Promise.resolve(
      Response.json(
        req.method === "POST"
          ? encodeLines([
              TicketContentLine.cases.Found.make({
                id: TicketId.make("T-70"),
                content: TicketContent.cases.Children.make({
                  value: { items: [sub("T-701")], nextCursor: "c1" }
                })
              })
            ])
          : encodePage({ items: [sub("T-702")], nextCursor: null })
      )
    )
  })
  const registry = AtomRegistry.make()
  const params = { orgSlug: "acme", slug: "paged" }
  const parent = TicketId.make("T-70")
  await fillTicketChildren(registry, params, [parent])
  expect(requests).toEqual(["POST", "GET c1"])
  const view = childTickets(childTicketsRequest("acme", "paged", parent))
  registry.mount(view)
  expect(registry.get(view)).toMatchObject({
    _tag: "Success",
    value: [
      expect.objectContaining({
        ticket: expect.objectContaining({ id: "T-701" })
      }),
      expect.objectContaining({
        ticket: expect.objectContaining({ id: "T-702" })
      })
    ]
  })
  registry.dispose()
})
