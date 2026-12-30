import type { DocSpaceRef } from "@pp/shared"
import { describe, expect, it } from "vitest"

import {
  presentDoc,
  presentDocHits,
  presentDocSpaces,
  presentDocTree
} from "./docs"
import { human } from "./format"

const doc = (id: string, title: string, space: typeof DocSpaceRef.Encoded) => ({
  id,
  parentId: null,
  title,
  updatedAt: null,
  pinned: false,
  space,
  canWrite: true
})
const spec = doc("spec0000", "Spec", { kind: "project", projectSlug: "app" })

describe("docs output", () => {
  it("names each space, whichever comes first", () => {
    const text = human(
      presentDocSpaces([
        { kind: "personal", docCount: 2, canWrite: true },
        {
          kind: "project",
          projectSlug: "app",
          docCount: 0,
          canWrite: false
        }
      ])
    )
    expect(text).toMatch(/personal\s+2\s+true/)
    expect(text).toMatch(/project\/app\s+0\s+false/)
  })

  it("shows each doc's space in lists and search results", () => {
    const docs = [doc("diary000", "Diary", { kind: "personal" }), spec]
    const hits = docs.map(({ id, title, space }) => ({
      id,
      title,
      space,
      match: { where: "title" }
    }))
    for (const shown of [presentDocTree({ docs }), presentDocHits(hits)]) {
      const text = human(shown)
      expect(text).toMatch(/diary000\s+Diary\s+personal/)
      expect(text).toMatch(/spec0000\s+Spec\s+project\/app/)
    }
  })

  it("shows a doc's space on one line above its content", () => {
    const text = human(
      presentDoc({
        ...spec,
        content: "One.\n\nTwo.",
        createdBy: null,
        createdAt: null
      })
    )
    expect(text).toMatch(/^space:\s+project\/app$/m)
    expect(text).toContain("content:\nOne.\n\nTwo.")
  })
})
