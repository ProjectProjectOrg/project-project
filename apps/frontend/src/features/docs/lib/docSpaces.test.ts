import { DocSpaceSummary } from "@pp/shared"
import * as Schema from "effect/Schema"
import { expect, it } from "vitest"

import { projectDocCount, spaceCount } from "./docSpaces"

const decodeSpaces = Schema.decodeUnknownSync(Schema.Array(DocSpaceSummary))

const project = (projectSlug: string, docCount: number) => ({
  kind: "project",
  projectSlug,
  docCount,
  canWrite: true
})

const spaces = decodeSpaces([
  project("web", 4),
  project("api", 3),
  { kind: "general", docCount: 2, canWrite: true },
  { kind: "personal", docCount: 0, canWrite: true }
])

it("counts a space's docs, telling an empty space from one the viewer lacks", () => {
  expect(spaceCount(spaces, { kind: "personal" })).toBe(0)
  expect(
    spaceCount(spaces, { kind: "project", projectSlug: "gone" })
  ).toBeNull()
  expect(projectDocCount(spaces)).toBe(7)
})
