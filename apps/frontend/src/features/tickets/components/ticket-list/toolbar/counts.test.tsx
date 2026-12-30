// @vitest-environment jsdom
import { RegistryContext } from "@effect/atom-react"
import {
  Group,
  GroupDetail,
  GroupId,
  Ticket,
  TicketId,
  TicketListQuery,
  TicketStatus
} from "@pp/shared"
import { makeTicket } from "@pp/shared/tickets/testing"
import { cleanup, renderHook, waitFor } from "@testing-library/react"
import * as DateTime from "effect/DateTime"
import * as Result from "effect/reactivity/AsyncResult"
import * as Registry from "effect/reactivity/AtomRegistry"
import * as Schema from "effect/Schema"
import type { ReactNode } from "react"
import { afterEach, beforeEach, expect, it } from "vitest"

import { stubFetch } from "@/api/testFetch"

import { useViewTicketCounts } from "./counts"

const fetchStub = stubFetch()

const decodeQuery = Schema.decodeSync(TicketListQuery)
const decodeGroupId = Schema.decodeSync(GroupId)
const encodeGroup = Schema.encodeSync(GroupDetail)
const encodeTickets = Schema.encodeSync(Schema.Array(Ticket))

const createdAt = "2026-10-01T00:00:00.000Z"
const instant = DateTime.toDate(DateTime.makeUnsafe(createdAt))

const statuses = [
  { slug: "todo", orderKey: "a", phase: "unstarted" },
  { slug: "in_progress", orderKey: "b", phase: "started" },
  { slug: "done", orderKey: "c", phase: "finished" }
].map((status) => ({
  ...status,
  label: status.slug,
  icon: "circle",
  color: "#123456",
  description: null,
  createdBy: "user-1",
  createdAt
}))

const byStatus = { todo: 5, in_progress: 1, done: 1 }

const sprintTickets = Object.entries(byStatus)
  .flatMap(([status, count]) => Array.from({ length: count }, () => status))
  .map((status, index) =>
    makeTicket({
      id: TicketId.make(`T-${index + 1}`),
      status: TicketStatus.make(status),
      updatedAt: instant
    })
  )

const sprintDetail: GroupDetail = {
  id: decodeGroupId("G-1"),
  name: "Sprint 1",
  kind: "sprint",
  tickets: sprintTickets.map(({ id }) => id),
  color: Schema.decodeSync(Group.fields.color)("#123456"),
  startsAt: null,
  endsAt: null,
  completedAt: null,
  createdBy: "user-1",
  createdAt: instant,
  updatedAt: instant,
  body: ""
}

const respond = ({ pathname, search }: URL) => {
  if (pathname.endsWith("/statuses")) return Response.json(statuses)
  if (pathname.endsWith("/groups/G-1"))
    return Response.json(encodeGroup(sprintDetail))
  if (pathname.endsWith("/groups/G-1/tickets"))
    return Response.json(encodeTickets(sprintTickets))
  if (!pathname.endsWith("/sprint-sections")) return null
  if (search.includes("in_progress")) return new Response(null, { status: 500 })
  if (search.includes("done")) return null
  return Response.json({
    total: 7,
    counts: { total: 7, byStatus },
    sections: []
  })
}

let registry = Registry.make()

beforeEach(() => {
  registry = Registry.make()
  fetchStub.set((input) => {
    const response = respond(
      new URL(input instanceof Request ? input.url : String(input))
    )
    return response === null
      ? new Promise<Response>(() => {})
      : Promise.resolve(response)
  })
})

afterEach(() => {
  cleanup()
  registry.dispose()
})

const wrapper = ({ children }: Readonly<{ children: ReactNode }>) => (
  <RegistryContext.Provider value={registry}>
    {children}
  </RegistryContext.Provider>
)

it("keeps known status counts during a first fetch without masking other requests or failures", async () => {
  const { result, rerender } = renderHook(
    ({ status, type }) =>
      useViewTicketCounts({
        orgSlug: "org",
        slug: "project",
        groupId: null,
        view: "list",
        grouping: "sprint",
        query: decodeQuery({
          status: status ? [status] : undefined,
          type: type ? ["bug" as const] : undefined,
          sort: { key: "title", dir: "asc" }
        })
      }),
    { wrapper, initialProps: { status: "", type: "" } }
  )

  await waitFor(() =>
    expect(Result.isSuccess(result.current) && result.current.value).toEqual({
      all: 7,
      todo: 5,
      in_progress: 1,
      done: 1
    })
  )

  rerender({ status: "done", type: "" })
  expect(
    Result.isSuccess(result.current) && result.current.value
  ).toMatchObject({
    done: 1
  })

  rerender({ status: "in_progress", type: "" })
  await waitFor(() => expect(Result.isFailure(result.current)).toBe(true))

  rerender({ status: "done", type: "bug" })
  expect(Result.isInitial(result.current)).toBe(true)
})

it("keeps sprint counts while the list loads for the first time", async () => {
  const sprintId = decodeGroupId("G-1")
  const otherSprintId = decodeGroupId("G-2")
  type Props = Readonly<{
    groupId: GroupId
    view: "board" | "list"
    archived: boolean
  }>
  const initialProps: Props = {
    groupId: sprintId,
    view: "board",
    archived: false
  }
  const { result, rerender } = renderHook(
    ({ groupId, view, archived }: Props) =>
      useViewTicketCounts({
        orgSlug: "org",
        slug: "project",
        groupId,
        view,
        grouping: "status",
        query: decodeQuery({
          groupId: [groupId],
          archived,
          updatedAfter: "2026-09-01T00:00:00.000Z"
        })
      }),
    { wrapper, initialProps }
  )

  await waitFor(() =>
    expect(Result.isSuccess(result.current) && result.current.value.all).toBe(7)
  )

  rerender({ groupId: sprintId, view: "list", archived: false })
  expect(Result.isSuccess(result.current) && result.current.value.all).toBe(7)

  rerender({ groupId: otherSprintId, view: "list", archived: false })
  expect(Result.isInitial(result.current)).toBe(true)

  rerender({ groupId: sprintId, view: "board", archived: true })
  expect(Result.isSuccess(result.current)).toBe(true)

  rerender({ groupId: sprintId, view: "list", archived: true })
  expect(Result.isInitial(result.current)).toBe(true)
})
