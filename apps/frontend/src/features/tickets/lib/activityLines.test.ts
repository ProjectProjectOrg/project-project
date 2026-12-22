import {
  TicketActivityChange,
  type ActivityCause,
  type TicketActivityChangeEncoded
} from "@pp/shared"
import * as DateTime from "effect/DateTime"
import * as Schema from "effect/Schema"
import { describe, expect, it } from "vitest"

import { m } from "@/paraglide/messages"

import { ActivityItem } from "./activityGroups"
import { ActivityLineBody, ActivityValue, activityLines } from "./activityLines"

const decodeChange = Schema.decodeUnknownSync(TicketActivityChange)
const at = DateTime.toDate(DateTime.makeUnsafe("2026-10-16T12:00:00Z"))

const changeItem = (
  change: TicketActivityChangeEncoded,
  cause: ActivityCause | null = null
) =>
  ActivityItem.entry({
    key: "a",
    entry: {
      kind: "change",
      id: "a",
      occurredAt: at,
      actor: { kind: "system", source: "automation" },
      cause,
      change: decodeChange(change)
    }
  })

const lines = (change: TicketActivityChangeEncoded) =>
  activityLines(changeItem(change))

describe("activityLines", () => {
  it("names both days of a due date change", () => {
    expect(
      lines({ kind: "due_changed", from: "2027-02-12", to: null })
    ).toEqual([
      {
        body: ActivityLineBody.field({
          label: m.tickets_activity_field_due(),
          from: ActivityValue.text({ text: "12 Feb 2027" }),
          to: ActivityValue.text({ text: m.tickets_activity_due_none() })
        }),
        cause: null
      }
    ])
  })

  it("gives added and removed assignees a line each, skipping empty sides", () => {
    expect(
      lines({ kind: "assignees_changed", added: ["u1", "u2"], removed: ["u3"] })
    ).toEqual([
      {
        body: ActivityLineBody.verb({
          verb: m.tickets_activity_assignees_added(),
          value: ActivityValue.people({ ids: ["u1", "u2"] })
        }),
        cause: null
      },
      {
        body: ActivityLineBody.verb({
          verb: m.tickets_activity_assignees_removed(),
          value: ActivityValue.people({ ids: ["u3"] })
        }),
        cause: null
      }
    ])
    expect(
      lines({ kind: "assignees_changed", added: [], removed: ["u3"] })
    ).toHaveLength(1)
  })

  it("quotes an archive reason when there is one", () => {
    expect(lines({ kind: "archived" })[0]?.body).toEqual(
      ActivityLineBody.plain({ text: m.tickets_activity_archived() })
    )
    expect(lines({ kind: "archived", reason: "Duplicate" })[0]?.body).toEqual(
      ActivityLineBody.quoted({
        text: m.tickets_activity_archived(),
        quote: "Duplicate"
      })
    )
  })

  it("appends the cause to every line of a caused change", () => {
    expect(
      activityLines(
        changeItem(
          { kind: "assignees_changed", added: ["u1"], removed: ["u2"] },
          "member_removed"
        )
      ).map((line) => line.cause)
    ).toEqual([
      m.tickets_activity_cause_member_removed(),
      m.tickets_activity_cause_member_removed()
    ])
  })

  it("shows a sprint move as one sprint field with its cause", () => {
    expect(
      activityLines(
        ActivityItem.sprint_moved({
          key: "a:b",
          actor: null,
          // @effect-diagnostics-next-line globalDate:off
          at: new Date(0),
          from: "Sprint 1",
          to: "Sprint 2",
          cause: "sprint_completed"
        })
      )
    ).toEqual([
      {
        body: ActivityLineBody.field({
          label: m.tickets_activity_field_sprint(),
          from: ActivityValue.group({ groupKind: "sprint", name: "Sprint 1" }),
          to: ActivityValue.group({ groupKind: "sprint", name: "Sprint 2" })
        }),
        cause: m.tickets_activity_cause_sprint_completed()
      }
    ])
  })
})
