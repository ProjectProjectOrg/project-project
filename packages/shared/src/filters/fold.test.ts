import { describe, expect, it } from "vitest"

import { foldText } from "./fold"

describe("foldText", () => {
  it.each([
    ["Café", "cafe"],
    ["Café", "cafe"],
    ["doesn’t", "doesn't"],
    ["İstanbul", "istanbul"],
    ["ΟΔΟΣ", "οδοσ"],
    ["бой", "бой"]
  ])("folds %s to %s", (text, folded) => {
    expect(foldText(text)).toBe(folded)
  })

  it("keeps every letter at its position, so highlights stay in place", () => {
    const text = "İ, ẞ, Ǆ and Ấ in Straße’s café: Ø ﬁ 👩‍💻"
    expect(foldText(text)).toHaveLength(text.length)
  })
})
