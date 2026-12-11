import { UserId, type TicketDescriptionRevision } from "@pp/shared"
import * as DateTime from "effect/DateTime"
import * as Schema from "effect/Schema"
import { describe, expect, it } from "vitest"

import {
  dateBucket,
  descriptionVersions,
  freezeHistoricalBlocks,
  groupVersionsByDate
} from "./descriptionHistoryVersions"

const date = (iso: string) => DateTime.toDate(DateTime.makeUnsafe(iso))

const creator = {
  id: Schema.decodeSync(UserId)("user-1"),
  email: "ada@example.com",
  name: "Ada",
  username: null,
  image: null
}

const actor = { kind: "system", source: "automation" } as const

const revision = (id: string, occurredAt: string, available = true) =>
  ({
    id,
    occurredAt: date(occurredAt),
    actor,
    fromHash: null,
    toHash: null,
    available
  }) satisfies TicketDescriptionRevision

const ticket = { createdAt: date("2026-12-01T08:00:00"), creator }

describe("descriptionVersions", () => {
  it("lists the current version, earlier edits and the original, newest first", () => {
    const versions = descriptionVersions(
      [
        revision("edit-3", "2026-12-10T14:25:00"),
        revision("edit-2", "2026-12-09T10:00:00"),
        revision("edit-1", "2026-12-02T09:00:00")
      ],
      ticket
    )
    expect(
      versions.map(({ revisionId, side, role, occurredAt, actor }) => ({
        revisionId,
        side,
        role,
        occurredAt,
        actor
      }))
    ).toEqual([
      {
        revisionId: "edit-3",
        side: "to",
        role: "current",
        occurredAt: date("2026-12-10T14:25:00"),
        actor
      },
      {
        revisionId: "edit-2",
        side: "to",
        role: "edit",
        occurredAt: date("2026-12-09T10:00:00"),
        actor
      },
      {
        revisionId: "edit-1",
        side: "to",
        role: "edit",
        occurredAt: date("2026-12-02T09:00:00"),
        actor
      },
      {
        revisionId: "edit-1",
        side: "from",
        role: "initial",
        occurredAt: ticket.createdAt,
        actor: { kind: "user", user: creator }
      }
    ])
  })

  it("leaves out the original when the oldest edit kept no snapshot", () => {
    const versions = descriptionVersions(
      [
        revision("edit-2", "2026-12-09T10:00:00"),
        revision("edit-1", "2026-12-02T09:00:00", false)
      ],
      ticket
    )
    expect(versions.map((version) => [version.key, version.available])).toEqual(
      [
        ["edit-2:to", true],
        ["edit-1:to", false]
      ]
    )
  })

  it("credits no one for the original of a ticket without a creator", () => {
    const versions = descriptionVersions(
      [revision("edit-1", "2026-12-02T09:00:00")],
      { ...ticket, creator: null }
    )
    expect(versions.at(-1)?.actor).toBe(null)
  })
})

describe("dateBucket", () => {
  const now = date("2026-12-10T09:00:00")

  it.each([
    ["2026-12-10T00:05:00", { kind: "today" }],
    ["2026-12-09T23:55:00", { kind: "yesterday" }],
    ["2026-12-07T12:00:00", { kind: "days", count: 3 }],
    ["2026-12-01T12:00:00", { kind: "lastWeek" }],
    ["2026-11-19T12:00:00", { kind: "weeks", count: 3 }],
    ["2026-10-02T12:00:00", { kind: "months", count: 2 }]
  ])("puts %s in %o", (at, bucket) => {
    expect(dateBucket(date(at), now)).toEqual(bucket)
  })

  it("falls back to the month for edits a year or more ago", () => {
    const at = date("2025-11-20T12:00:00")
    expect(dateBucket(at, now)).toEqual({ kind: "month", at })
  })
})

describe("groupVersionsByDate", () => {
  it("groups consecutive versions that fall in the same bucket", () => {
    const versions = descriptionVersions(
      [
        revision("edit-3", "2026-12-10T14:25:00"),
        revision("edit-2", "2026-12-10T08:00:00"),
        revision("edit-1", "2026-12-07T09:00:00")
      ],
      { ...ticket, createdAt: date("2026-12-07T08:00:00") }
    )
    expect(
      groupVersionsByDate(versions, date("2026-12-10T18:00:00")).map(
        (group) => [group.bucket, group.versions.map((version) => version.key)]
      )
    ).toEqual([
      [{ kind: "today" }, ["edit-3:to", "edit-2:to"]],
      [{ kind: "days", count: 3 }, ["edit-1:to", "edit-1:from"]]
    ])
  })
})

describe("freezeHistoricalBlocks", () => {
  it("freezes synced blocks to their stored content while keeping normal blocks", () => {
    const input = [
      '<block type="context">\n\n## Context\n\nStored context\n\n</block>',
      '<block type="definition-of-done" sync>\n\n## Definition of done\n\n- [x] Old step\n\n</block>'
    ].join("\n\n")
    const frozen = freezeHistoricalBlocks(input)
    expect(frozen).toContain('<block type="context">')
    expect(frozen).toContain('<block type="definition-of-done">')
    expect(frozen).not.toContain(" sync>")
    expect(frozen).toContain("- [x] Old step")
  })
})
