import {
  GroupId,
  UserId,
  type ActivityCause,
  type GroupKind,
  type TicketActivityActor,
  type TicketActivityEntry,
  type User
} from "@pp/shared"
import * as DateTime from "effect/DateTime"
import * as Schema from "effect/Schema"
import { describe, expect, it } from "vitest"

import { ActivityItem, activityItems } from "./activityGroups"

const userId = Schema.decodeUnknownSync(UserId)
const groupId = Schema.decodeUnknownSync(GroupId)

const user = (id: string) =>
  ({
    id: userId(id),
    email: `${id}@example.com`,
    name: id,
    username: null,
    image: null,
    createdAt: DateTime.toDate(DateTime.makeUnsafe("2026-01-01T00:00:00Z")),
    activeOrgSlug: null,
    personalGithub: { connected: false },
    settings: {
      avatarSource: null,
      editorPreference: "github",
      chipColors: "flat",
      timeZone: null
    },
    personalEverhour: {
      connected: false,
      everhourUserId: null,
      name: null,
      email: null,
      lastVerifiedAt: null,
      lastCheckError: null
    },
    avatarOptions: []
  }) satisfies User

const wouter: TicketActivityActor = { kind: "user", user: user("wouter") }

const localDate = (localTime: string) => {
  const [date, time] = localTime.split("T")
  const [year, month, day] = date.split("-").map(Number)
  const [hour, minute] = time.split(":").map(Number)
  // @effect-diagnostics-next-line globalDate:off
  return new Date(year, month - 1, day, hour, minute)
}

const entry = (id: string, localTime: string, actor: TicketActivityActor) =>
  ({
    kind: "change",
    id,
    occurredAt: localDate(localTime),
    actor,
    cause: null,
    change: { kind: "description_edited" }
  }) satisfies TicketActivityEntry

const membership = (
  id: string,
  localTime: string,
  kind: "group_added" | "group_removed",
  name: string,
  options: Readonly<{ groupKind?: GroupKind; cause?: ActivityCause }> = {}
) =>
  ({
    kind: "change",
    id,
    occurredAt: localDate(localTime),
    actor: wouter,
    cause: options.cause ?? null,
    change: {
      kind,
      groupId: groupId(`G-${name.length}`),
      groupKind: options.groupKind ?? "sprint",
      name
    }
  }) satisfies TicketActivityEntry

const lines = (entries: ReadonlyArray<TicketActivityEntry>) =>
  activityItems(entries).map((item) =>
    ActivityItem.$is("entry")(item)
      ? item.entry.id
      : `${item.from} -> ${item.to}${item.cause ? ` (${item.cause})` : ""}`
  )

describe("activityItems", () => {
  it("reads leaving one sprint and joining another as one move", () => {
    expect(
      lines([
        entry("edit", "2026-10-16T12:05:00", wouter),
        membership("in", "2026-10-16T12:00:01", "group_added", "Sprint 13"),
        membership("out", "2026-10-16T12:00:00", "group_removed", "Sprint 12")
      ])
    ).toEqual(["edit", "Sprint 12 -> Sprint 13"])
  })

  it("keeps the cause of a carryover", () => {
    expect(
      lines([
        membership("in", "2026-10-16T12:00:00", "group_added", "Sprint 13", {
          cause: "sprint_completed"
        }),
        membership("out", "2026-10-16T12:00:00", "group_removed", "Sprint 12", {
          cause: "sprint_completed"
        })
      ])
    ).toEqual(["Sprint 12 -> Sprint 13 (sprint_completed)"])
  })

  it("leaves sprint changes apart when they are not one move", () => {
    expect(
      lines([
        membership("later", "2026-10-16T12:05:00", "group_added", "Sprint 13"),
        membership("out", "2026-10-16T12:00:00", "group_removed", "Sprint 12"),
        membership("epic", "2026-10-16T11:00:01", "group_added", "Billing", {
          groupKind: "epic"
        }),
        membership("old", "2026-10-16T11:00:00", "group_removed", "Platform", {
          groupKind: "epic"
        })
      ])
    ).toEqual(["later", "out", "epic", "old"])
  })

  it("leaves joining and quickly leaving the same sprint apart", () => {
    expect(
      lines([
        membership("out", "2026-10-16T12:00:05", "group_removed", "Sprint 12"),
        membership("in", "2026-10-16T12:00:00", "group_added", "Sprint 12")
      ])
    ).toEqual(["out", "in"])
  })
})
