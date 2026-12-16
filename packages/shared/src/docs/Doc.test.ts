import { describe, expect, it } from "vitest"

import { docSlug, isDocPath } from "./Doc"

describe("isDocPath", () => {
  it("accepts nested names with spaces and capitals", () => {
    expect(isDocPath("Architecture/Getting started")).toBe(true)
  })

  it.each([
    "",
    "a//b",
    "../secrets",
    ".git/HEAD",
    "trailing.",
    "trailing ",
    " leading",
    "back\\slash",
    "what?",
    "line\nbreak",
    "界".repeat(67)
  ])("rejects %j", (path) => {
    expect(isDocPath(path)).toBe(false)
  })
})

describe("docSlug", () => {
  it.each([
    ["Auth flow", "auth-flow"],
    ["Café & Crème brûlée", "cafe-creme-brulee"],
    ["  --Draft!--  ", "draft"],
    ["界", "untitled"]
  ])("names %j %j", (title, slug) => {
    expect(docSlug(title)).toBe(slug)
  })
})
