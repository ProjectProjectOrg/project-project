import { DocSummary } from "@pp/shared"
import * as DateTime from "effect/DateTime"
import * as Schema from "effect/Schema"
import { expect, it } from "vitest"

import { recentGroups } from "./docRecency"

const decodeDoc = Schema.decodeUnknownSync(DocSummary)

const edited = (title: string, updatedAt: string | null) =>
  decodeDoc({
    id: "abcd1234",
    parentId: null,
    title,
    updatedAt,
    pinned: false,
    space: { kind: "general" },
    canWrite: true
  })

it("groups docs by calendar day in the viewer's time zone, newest first", () => {
  const groups = recentGroups(
    [
      edited("Undated", null),
      edited("Just before midnight", "2026-12-28T22:59:00Z"),
      edited("Morning", "2026-12-29T08:00:00Z"),
      edited("Just after midnight", "2026-12-28T23:01:00Z"),
      edited("Six days ago", "2026-12-23T12:00:00Z"),
      edited("A week ago", "2026-12-22T12:00:00Z")
    ],
    Date.parse("2026-12-29T11:00:00Z"),
    DateTime.zoneMakeOffset(60 * 60 * 1000)
  )
  expect(
    groups.map(({ key, docs }) => [key, docs.map((doc) => doc.title)])
  ).toEqual([
    ["today", ["Morning", "Just after midnight"]],
    ["yesterday", ["Just before midnight"]],
    ["thisWeek", ["Six days ago"]],
    ["earlier", ["A week ago", "Undated"]]
  ])
})
