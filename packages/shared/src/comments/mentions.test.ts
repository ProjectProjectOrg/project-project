import { describe, expect, it } from "vitest"

import {
  extractMentionLinks,
  parseMentionHref,
  parseTicketMentionId,
  rewriteTicketMentions
} from "./mentions"

describe("parseTicketMentionId", () => {
  it("reads an empty project as the text's own project", () => {
    expect(parseTicketMentionId("/T-1")).toEqual({
      projectSlug: null,
      ticketId: "T-1"
    })
  })
})

describe("parseMentionHref", () => {
  it("returns null for non-mention hrefs", () => {
    expect(parseMentionHref("https://example.com")).toBeNull()
    expect(parseMentionHref("mailto:a@b.com")).toBeNull()
    expect(parseMentionHref("")).toBeNull()
  })
  it("returns null for unknown mention types", () => {
    expect(parseMentionHref("mention:doc/foo")).toBeNull()
    expect(parseMentionHref("mention:foo/bar")).toBeNull()
  })
  it("returns null for malformed mention hrefs", () => {
    expect(parseMentionHref("mention:user")).toBeNull()
    expect(parseMentionHref("mention:user/")).toBeNull()
    expect(parseMentionHref("mention:/foo")).toBeNull()
  })
})

describe("extractMentionLinks", () => {
  it("picks up well-formed user and ticket links", () => {
    const body =
      "See [Wouter](mention:user/abc) and [Bug](mention:ticket/T-7) for context."
    const links = extractMentionLinks(body)
    expect(links).toHaveLength(2)
    expect(links[0]).toEqual({
      label: "Wouter",
      href: "mention:user/abc",
      parsed: { type: "user", id: "abc" }
    })
    expect(links[1].parsed).toEqual({ type: "ticket", id: "T-7" })
  })

  it("flags malformed mention hrefs (parsed: null)", () => {
    const body = "Bad [x](mention:user/) and [y](mention:doc/foo)"
    const links = extractMentionLinks(body)
    expect(links).toHaveLength(2)
    expect(links.every((l) => l.parsed === null)).toBe(true)
  })

  it("ignores non-mention links", () => {
    const body = "See [docs](https://example.com) and [home](/page)"
    expect(extractMentionLinks(body)).toHaveLength(0)
  })

  it("captures empty labels (so the caller can reject them)", () => {
    const links = extractMentionLinks("[](mention:user/abc)")
    expect(links).toEqual([
      {
        label: "",
        href: "mention:user/abc",
        parsed: { type: "user", id: "abc" }
      }
    ])
  })
})

describe("rewriteTicketMentions", () => {
  it("moves the ticket part of a comment mention and keeps the comment", () => {
    const moved = rewriteTicketMentions(
      "Said in [T-12](mention:comment/T-12/c_01ABC).",
      (target) =>
        target.ticketId === "T-12"
          ? { projectSlug: "other", ticketId: "OT-3" }
          : null
    )

    expect(moved).toBe("Said in [OT-3](mention:comment/other/OT-3/c_01ABC).")
  })
})
