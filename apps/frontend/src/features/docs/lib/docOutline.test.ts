import { describe, expect, it } from "vitest"

import { activeHeading } from "./docOutline"

describe("activeHeading", () => {
  const tops = [
    { key: "intro", top: -400 },
    { key: "setup", top: 40 },
    { key: "faq", top: 600 }
  ]

  it("is the last heading at or above the reading line", () => {
    expect(activeHeading(tops, 120)).toBe("setup")
  })

  it("is none before the first heading reaches the line", () => {
    expect(activeHeading([{ key: "intro", top: 300 }], 120)).toBeNull()
  })
})
