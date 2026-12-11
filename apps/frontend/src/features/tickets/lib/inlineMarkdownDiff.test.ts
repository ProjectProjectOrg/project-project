import { describe, expect, it } from "vitest"

import { diffInline, parseInlineTokens } from "./inlineMarkdownDiff"

describe("diffInline", () => {
  it("marks replaced words inside an otherwise unchanged sentence", () => {
    expect(
      diffInline("Ship the old flow today", "Ship the new flow today")
    ).toEqual([
      { kind: "same", span: { kind: "text", text: "Ship the " } },
      { kind: "removed", span: { kind: "text", text: "old" } },
      { kind: "added", span: { kind: "text", text: "new" } },
      { kind: "same", span: { kind: "text", text: " flow today" } }
    ])
  })

  it("parses inline formatting, code and mentions without leaking syntax", () => {
    expect(
      diffInline(
        "Keep **plain markdown** and `snake_case`",
        "Keep **plain markdown** and `snake_case` for [AV-2](mention:ticket/AV-2)"
      )
    ).toEqual([
      { kind: "same", span: { kind: "text", text: "Keep " } },
      {
        kind: "same",
        span: { kind: "text", text: "plain markdown", marks: { strong: true } }
      },
      { kind: "same", span: { kind: "text", text: " and " } },
      { kind: "same", span: { kind: "code", text: "snake_case" } },
      { kind: "added", span: { kind: "text", text: " for " } },
      {
        kind: "added",
        span: { kind: "mention", type: "ticket", id: "AV-2", label: "AV-2" }
      }
    ])
  })

  it("leaves underscores inside identifiers alone", () => {
    expect(diffInline("use foo_bar_baz", "use foo_bar_baz now")).toEqual([
      { kind: "same", span: { kind: "text", text: "use foo_bar_baz" } },
      { kind: "added", span: { kind: "text", text: " now" } }
    ])
  })

  it("stays within the alignment budget on long paragraphs", () => {
    const prefix = Array.from({ length: 3000 }, (_, i) => `word${i}`).join(" ")
    expect(
      diffInline(`${prefix} old tail`, `${prefix} new tail`).filter(
        (part) => part.kind !== "same"
      )
    ).toEqual([
      { kind: "removed", span: { kind: "text", text: "old" } },
      { kind: "added", span: { kind: "text", text: "new" } }
    ])
  })
})

describe("parseInlineTokens", () => {
  it("decodes escapes and entities, and turns autolinks, bare links and images into readable text", () => {
    expect(
      parseInlineTokens(
        "\\*Tom &amp; Jerry&#x20;<https://a.dev> https://b.dev, ![logo](x.png)"
      )
    ).toEqual([
      { kind: "text", text: "*Tom" },
      { kind: "text", text: " " },
      { kind: "text", text: "&" },
      { kind: "text", text: " " },
      { kind: "text", text: "Jerry" },
      { kind: "text", text: " " },
      {
        kind: "text",
        text: "https://a.dev",
        marks: { href: "https://a.dev" }
      },
      { kind: "text", text: " " },
      {
        kind: "text",
        text: "https://b.dev",
        marks: { href: "https://b.dev" }
      },
      { kind: "text", text: "," },
      { kind: "text", text: " " },
      { kind: "text", text: "logo" }
    ])
  })
})
