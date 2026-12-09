import { describe, expect, it } from "vitest"

import { isDocPath } from "./Doc"

describe("isDocPath", () => {
  it("accepts nested names with spaces and capitals", () => {
    expect(isDocPath("Architecture/Getting started")).toBe(true)
  })

  it.each([
    "",
    "a//b",
    "../secrets",
    ".git/HEAD",
    "notes/.keep",
    "trailing.",
    "trailing ",
    " leading",
    "back\\slash",
    "what?",
    "line\nbreak",
    "x".repeat(121)
  ])("rejects %j", (path) => {
    expect(isDocPath(path)).toBe(false)
  })
})
