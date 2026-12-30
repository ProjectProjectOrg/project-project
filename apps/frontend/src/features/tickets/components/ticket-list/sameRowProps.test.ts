import { TagName, TicketId, type Member } from "@pp/shared"
import { makeTicket } from "@pp/shared/tickets/testing"
import * as DateTime from "effect/DateTime"
import { expect, it } from "vitest"

import {
  childTicketUpdates,
  childTicketsRequest
} from "@/features/tickets/atoms/childTickets"

import type { RowProps } from "./Row"
import { sameRowProps } from "./sameRowProps"

const members: ReadonlyArray<Member> = []
const update = childTicketUpdates(
  childTicketsRequest("acme", "app", TicketId.make("T-9"))
)
const ticket = makeTicket({
  tags: [TagName.make("bug")],
  gitState: { tag: "branch_no_pr", name: "feat/T-1", baseBranch: "main" }
})
const props = { update, ticket, members } satisfies RowProps

it("keeps a row whose refetched ticket has the same contents", () => {
  expect(
    sameRowProps(props, { ...props, ticket: structuredClone(ticket) })
  ).toBe(true)
})

it("renders a row again when a nested ticket field changes", () => {
  const moved = {
    ...structuredClone(ticket),
    gitState: { tag: "branch_no_pr", name: "feat/T-2", baseBranch: "main" }
  } satisfies RowProps["ticket"]
  expect(sameRowProps(props, { ...props, ticket: moved })).toBe(false)
  expect(
    sameRowProps(props, {
      ...props,
      ticket: {
        ...ticket,
        updatedAt: DateTime.toDate(
          DateTime.add(DateTime.fromDateUnsafe(ticket.updatedAt), {
            milliseconds: 1
          })
        )
      }
    })
  ).toBe(false)
})

it("renders a row again when another prop changes", () => {
  expect(sameRowProps(props, { ...props, members: [] })).toBe(false)
  expect(sameRowProps<RowProps>(props, { ...props, pending: true })).toBe(false)
})
