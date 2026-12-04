import {
  EMPTY_TICKET_RELATIONS,
  TicketId,
  TicketStatus,
  type LinkedTicket,
  type TicketRelations
} from "@pp/shared"
import * as DateTime from "effect/DateTime"
import * as Schema from "effect/Schema"
import { describe, expect, it } from "vitest"

import {
  openBlockers,
  pickBlock,
  previewRelationGroups,
  removableRelations
} from "./relationGroups"

const archivedOn = DateTime.toDate(DateTime.makeUnsafe("2026-04-02T00:00:00Z"))
const ticketId = Schema.decodeSync(TicketId)
const ticketStatus = Schema.decodeSync(TicketStatus)

const linked = (id: string, status = "todo", archivedAt: Date | null = null) =>
  ({
    id: ticketId(id),
    title: id,
    status: ticketStatus(status),
    archivedAt
  }) satisfies LinkedTicket

const relations: TicketRelations = {
  ...EMPTY_TICKET_RELATIONS,
  blockedBy: [
    linked("T-2"),
    linked("T-3", "done"),
    linked("T-4", "todo", archivedOn)
  ],
  blocking: [linked("T-5")],
  related: [linked("T-6")]
}

describe("pickBlock", () => {
  it.each([
    ["blockedBy", "T-2", "linked"],
    ["blockedBy", "T-5", "loop"],
    ["blocking", "T-2", "loop"],
    ["blocking", "T-5", "linked"],
    ["related", "T-6", "linked"],
    ["related", "T-2", null],
    ["blockedBy", "T-9", null]
  ] as const)("%s %s is %s", (kind, target, expected) => {
    expect(pickBlock(relations, kind, target)).toBe(expected)
  })

  it("blocks from a list row's links alone", () => {
    const links = {
      blockedBy: [{ id: ticketId("T-2"), open: true }],
      blocking: [{ id: ticketId("T-3"), open: true }],
      related: []
    }
    expect(pickBlock(links, "blockedBy", "T-2")).toBe("linked")
    expect(pickBlock(links, "blockedBy", "T-3")).toBe("loop")
  })
})

describe("openBlockers", () => {
  it("leaves out finished and archived blockers", () => {
    expect(
      openBlockers(relations, new Set(["done"])).map((ticket) => ticket.id)
    ).toEqual(["T-2"])
  })
})

describe("removableRelations", () => {
  it("lists marked relations but not duplicates, which only archiving undoes", () => {
    const removable = removableRelations({
      ...relations,
      duplicateOf: linked("T-7"),
      duplicates: [linked("T-8")]
    })
    expect(removable.map(({ kind, linked }) => `${kind}:${linked.id}`)).toEqual(
      [
        "blockedBy:T-2",
        "blockedBy:T-3",
        "blockedBy:T-4",
        "blocking:T-5",
        "related:T-6"
      ]
    )
  })
})

it("keeps archived originals and duplicates visible in duplicate previews", () => {
  const shown = previewRelationGroups(
    {
      ...EMPTY_TICKET_RELATIONS,
      duplicateOf: linked("T-7", "done", archivedOn),
      duplicates: [linked("T-8", "todo", archivedOn)]
    },
    "duplicates",
    new Set(["done"])
  )
  expect(
    shown.map(({ key, tickets }) => ({
      key,
      ids: tickets.map((ticket) => ticket.id)
    }))
  ).toEqual([
    { key: "duplicateOf", ids: ["T-7"] },
    { key: "duplicates", ids: ["T-8"] }
  ])
})
