import * as Y from "@y/y"
import { describe, expect, it } from "vitest"

import { editDoc, readDoc, seedDoc } from "./headless"

describe("editDoc", () => {
  it("rewrites only the blocks that changed, so a concurrent edit elsewhere survives", () => {
    const seed = seedDoc("First paragraph.\n\nSecond paragraph.")
    const typed = editDoc(
      seed,
      "First paragraph, typed.\n\nSecond paragraph.",
      "user:a"
    )
    const fromApi = editDoc(
      seed,
      "First paragraph.\n\nSecond paragraph, from the API.",
      "agent:b"
    )
    if (typed === null || fromApi === null) throw new Error("expected edits")

    const merged = new Y.Doc()
    for (const update of [seed, typed, fromApi]) Y.applyUpdate(merged, update)
    expect(readDoc(Y.encodeStateAsUpdate(merged))).toBe(
      "First paragraph, typed.\n\nSecond paragraph, from the API."
    )
  })

  it("keeps someone's typing where they typed it when an edit lands in the same paragraph", () => {
    const seed = seedDoc("The quick fox jumps.")
    const typed = editDoc(seed, "The quick brown fox jumps.", "user:a")
    const fromApi = editDoc(
      seed,
      "The quick fox jumps over the dog.",
      "agent:b"
    )
    if (typed === null || fromApi === null) throw new Error("expected edits")

    const merged = new Y.Doc()
    for (const update of [seed, typed, fromApi]) Y.applyUpdate(merged, update)
    expect(readDoc(Y.encodeStateAsUpdate(merged))).toBe(
      "The quick brown fox jumps over the dog."
    )
  })
})
