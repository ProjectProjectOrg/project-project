import { EMPTY_LAYER, GALLERY_TYPES, resolveLibrary } from "@pp/shared"
import { describe, expect, it } from "vitest"

import { replacementTypes } from "./deletePlan"

const spike = GALLERY_TYPES.find((type) => type.key === "spike")!
const library = resolveLibrary(
  {
    org: EMPTY_LAYER,
    project: { ...EMPTY_LAYER, types: [spike], hiddenTypes: ["chore"] }
  },
  true
)

describe("replacementTypes", () => {
  it("offers visible types other than the deleted one and epic", () => {
    expect(replacementTypes(library, "spike").map((type) => type.key)).toEqual([
      "bug",
      "feat"
    ])
  })
})
