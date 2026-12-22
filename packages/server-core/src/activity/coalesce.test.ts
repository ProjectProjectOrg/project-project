import {
  ActivityActor,
  TicketStatus,
  type ActivityCause,
  type TicketActivityChange
} from "@pp/shared"
import * as DateTime from "effect/DateTime"
import * as Schema from "effect/Schema"
import { describe, expect, it } from "vitest"

import { coalesceActivity, coalesceDescriptionRevisions } from "./coalesce"
import type * as TicketActivity from "./TicketActivity"

const status = Schema.decodeUnknownSync(TicketStatus)
const wouter = ActivityActor.user("wouter")
const luuk = ActivityActor.user("luuk")
const start = DateTime.toEpochMillis(
  DateTime.makeUnsafe("2026-10-16T09:00:00Z")
)

let sequence = 0
const entry = (
  secondsAfterStart: number,
  change: TicketActivityChange,
  actor: ActivityActor["Service"] = wouter,
  cause: ActivityCause | null = null
) => {
  sequence += 1
  return {
    id: `a${sequence}`,
    seq: sequence,
    occurredAt: DateTime.toDate(
      DateTime.makeUnsafe(start + secondsAfterStart * 1000)
    ),
    actor,
    cause,
    change
  } satisfies TicketActivity.StoredTicketActivity
}

const moved = (from: string, to: string) =>
  ({
    kind: "status_changed",
    from: status(from),
    to: status(to)
  }) satisfies TicketActivityChange
const edited: TicketActivityChange = { kind: "description_edited" }

const newestFirst = (
  entries: ReadonlyArray<TicketActivity.StoredTicketActivity>
) => [...entries].reverse()

describe("coalesceActivity", () => {
  it("merges successive estimate edits while keeping the initial value", () => {
    const first = entry(0, {
      kind: "estimate_changed",
      from: null,
      to: { unit: "points", value: 3 }
    })
    const second = entry(30, {
      kind: "estimate_changed",
      from: { unit: "points", value: 3 },
      to: { unit: "points", value: 5 }
    })
    expect(coalesceActivity(newestFirst([first, second]))).toEqual([
      {
        ...second,
        id: first.id,
        change: {
          kind: "estimate_changed",
          from: null,
          to: { unit: "points", value: 5 }
        }
      }
    ])
  })

  it("merges a corrected due date into one change", () => {
    const first = entry(0, {
      kind: "due_changed",
      from: null,
      to: "2027-02-12"
    })
    const second = entry(30, {
      kind: "due_changed",
      from: "2027-02-12",
      to: "2027-02-26"
    })
    expect(coalesceActivity(newestFirst([first, second]))).toEqual([
      {
        ...second,
        id: first.id,
        change: { kind: "due_changed", from: null, to: "2027-02-26" }
      }
    ])
  })

  it("drops reverted estimate changes using their values", () => {
    const first = entry(0, {
      kind: "estimate_changed",
      from: { unit: "points", value: 3 },
      to: { unit: "points", value: 5 }
    })
    const second = entry(30, {
      kind: "estimate_changed",
      from: { unit: "points", value: 5 },
      to: { unit: "points", value: 3 }
    })
    expect(coalesceActivity(newestFirst([first, second]))).toEqual([])
  })

  it("drops description edits that end where they started", () => {
    const typed = entry(0, {
      kind: "description_edited",
      fromHash: "empty",
      toHash: "draft"
    })
    const cleared = entry(20, {
      kind: "description_edited",
      fromHash: "draft",
      toHash: "empty"
    })
    expect(coalesceActivity(newestFirst([typed, cleared]))).toEqual([])
  })

  it("collapses a burst of description edits into one entry that keeps its first id", () => {
    const first = entry(0, edited)
    const second = entry(5 * 60, edited)
    const third = entry(14 * 60, edited)
    expect(coalesceActivity(newestFirst([first, second, third]))).toEqual([
      { ...third, id: first.id }
    ])
  })

  it("keeps description edits more than ten minutes apart", () => {
    const first = entry(0, edited)
    const second = entry(11 * 60, edited)
    expect(coalesceActivity(newestFirst([first, second]))).toEqual([
      second,
      first
    ])
  })

  it("keeps description edits by different people", () => {
    const first = entry(0, edited, luuk)
    const second = entry(60, edited)
    expect(coalesceActivity(newestFirst([first, second]))).toEqual([
      second,
      first
    ])
  })

  it("drops a status change that was reverted within a minute", () => {
    const there = entry(0, moved("todo", "in_progress"))
    const back = entry(20, moved("in_progress", "todo"))
    const kept = entry(30, { kind: "title_changed", from: "a", to: "b" })
    expect(coalesceActivity(newestFirst([there, back, kept]))).toEqual([kept])
  })

  it("merges quick successive status changes into one", () => {
    const first = entry(0, moved("todo", "in_progress"))
    const second = entry(30, moved("in_progress", "done"))
    expect(coalesceActivity(newestFirst([first, second]))).toEqual([
      { ...second, id: first.id, change: moved("todo", "done") }
    ])
  })

  it("does not merge across another person's change of the same field", () => {
    const first = entry(0, moved("todo", "in_progress"))
    const other = entry(10, moved("in_progress", "done"), luuk)
    const third = entry(20, moved("done", "todo"))
    expect(coalesceActivity(newestFirst([first, other, third]))).toEqual([
      third,
      other,
      first
    ])
  })

  it("keeps changes with different causes apart", () => {
    const manual = entry(0, moved("todo", "review"))
    const remapped = entry(
      10,
      moved("review", "todo"),
      wouter,
      "status_removed"
    )
    expect(coalesceActivity(newestFirst([manual, remapped]))).toEqual([
      remapped,
      manual
    ])
  })
})

describe("coalesceDescriptionRevisions", () => {
  const hash = (ch: string) => ch.repeat(64)

  it("keeps a restore to an older version separate from the current autosave session", () => {
    const initial = entry(0, {
      kind: "description_edited",
      fromHash: hash("a"),
      toHash: hash("c")
    })
    const edit = entry(20 * 60, {
      kind: "description_edited",
      fromHash: hash("c"),
      toHash: hash("d")
    })
    const restore = entry(21 * 60, {
      kind: "description_edited",
      fromHash: hash("d"),
      toHash: hash("a")
    })
    const revisions = coalesceDescriptionRevisions(
      newestFirst([initial, edit, restore])
    )
    expect(
      revisions.map((revision) => [revision.fromHash, revision.toHash])
    ).toEqual([
      [hash("d"), hash("a")],
      [hash("c"), hash("d")],
      [hash("a"), hash("c")]
    ])
  })
})
