import { DocSummary } from "@pp/shared"
import * as DateTime from "effect/DateTime"
import * as Schema from "effect/Schema"
import { expect, it } from "vitest"

import { filteredDocs, searchedDocs, type DocsFilter } from "./docsFilter"

const decodeDoc = Schema.decodeUnknownSync(DocSummary)

const doc = (id: string, fields: Partial<typeof DocSummary.Encoded> = {}) =>
  decodeDoc({
    id,
    parentId: null,
    title: id,
    updatedAt: "2026-12-29T08:00:00Z",
    pinned: false,
    space: { kind: "general" },
    canWrite: true,
    ...fields
  })

const personal = doc("personal", { space: { kind: "personal" } })
const general = doc("generals")
const atlas = doc("atlasdoc", {
  space: { kind: "project", projectSlug: "atlas" }
})
const borealis = doc("borealis", {
  space: { kind: "project", projectSlug: "borealis" }
})
const everywhere = [personal, general, atlas, borealis]

const context = {
  now: Date.parse("2026-12-29T11:00:00Z"),
  pinnedIds: new Set<DocSummary["id"]>(),
  timeZone: DateTime.zoneMakeOffset(60 * 60 * 1000)
}

it.each<Readonly<{ filter: DocsFilter; kept: ReadonlyArray<DocSummary> }>>([
  { filter: {}, kept: everywhere },
  { filter: { spaces: ["project"] }, kept: [atlas, borealis] },
  { filter: { projects: ["atlas"] }, kept: [atlas] },
  {
    filter: { spaces: ["personal"], projects: ["atlas"] },
    kept: [personal, atlas]
  },
  {
    filter: { spaces: ["general", "project"], projects: ["borealis"] },
    kept: [general, borealis]
  }
])("keeps the docs in any chosen place: $filter", ({ filter, kept }) => {
  expect(filteredDocs(everywhere, filter, context)).toEqual(kept)
})

it("counts Updated in calendar days of the viewer's time zone", () => {
  const docs = [
    doc("midnight", { updatedAt: "2026-12-28T23:01:00Z" }),
    doc("lastweek", { updatedAt: "2026-12-22T23:01:00Z" }),
    doc("lastmont", { updatedAt: "2026-11-29T23:01:00Z" }),
    doc("longgone", { updatedAt: "2026-11-29T22:59:00Z" }),
    doc("undatedd", { updatedAt: null })
  ]
  const kept = (updated: DocsFilter["updated"]) =>
    filteredDocs(docs, { updated }, context).map(({ id }) => id)
  expect(kept("today")).toEqual(["midnight"])
  expect(kept("last7")).toEqual(["midnight", "lastweek"])
  expect(kept("last30")).toEqual(["midnight", "lastweek", "lastmont"])
})

it("keeps docs pinned for everyone and the viewer's own pins", () => {
  const shared = doc("everyone", { pinned: true })
  expect(
    filteredDocs(
      [general, shared, personal],
      { pinned: true },
      { ...context, pinnedIds: new Set([personal.id]) }
    )
  ).toEqual([shared, personal])
})

it("finds docs by title or text, once each and only those in view", () => {
  const deploy = doc("deployed", { title: "How we deploy" })
  const runbook = doc("runbooks", { title: "Runbook" })
  const lunch = doc("lunchesx", { title: "Lunch" })
  expect(
    searchedDocs({ docs: [runbook, lunch, deploy] }, " Deploy ", [
      deploy,
      runbook,
      atlas
    ])
  ).toEqual([runbook, deploy])
})
