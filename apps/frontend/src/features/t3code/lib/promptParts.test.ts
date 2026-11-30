import { describe, expect, it } from "vitest"

import {
  parsePrompt,
  parsePromptLine,
  previewLines,
  textAfterLastSkill
} from "./promptParts"

describe("parsePromptLine", () => {
  it("turns known fields into fields and skills into skills", () => {
    expect(
      parsePromptLine("Work on {{ticket.id}}: {{ ticket.title }} $full-send")
    ).toEqual([
      { kind: "text", text: "Work on " },
      { kind: "field", field: "ticket.id" },
      { kind: "text", text: ": " },
      { kind: "field", field: "ticket.title" },
      { kind: "text", text: " " },
      { kind: "skill", text: "$full-send" }
    ])
  })

  it("keeps unknown placeholders and prices as text", () => {
    expect(parsePromptLine("{{ticket.owner}} costs $5")).toEqual([
      { kind: "text", text: "{{ticket.owner}} costs $5" }
    ])
  })
})

describe("parsePrompt", () => {
  it("splits lines", () => {
    expect(parsePrompt("a\n\nb")).toHaveLength(3)
  })
})

describe("textAfterLastSkill", () => {
  it("notices text after the last skill", () => {
    expect(textAfterLastSkill("Do it\n$full-send")).toBe(false)
    expect(textAfterLastSkill("$full-send\nand more")).toBe(true)
    expect(textAfterLastSkill("no skill here")).toBe(false)
  })
})

describe("previewLines", () => {
  const values = {
    "ticket.id": "PP-12",
    "ticket.title": "Fix it",
    "ticket.url": "https://x/t/PP-12",
    "ticket.type": "bug",
    "ticket.status": "todo",
    "ticket.description": "One\nTwo",
    "project.name": "Web",
    branch: "fix/PP-12",
    instructions: ""
  }

  it("marks the values that came from fields", () => {
    expect(previewLines("Work on {{ticket.id}} $go", values)).toEqual([
      [
        { kind: "text", text: "Work on " },
        { kind: "value", text: "PP-12" },
        { kind: "text", text: " " },
        { kind: "skill", text: "$go" }
      ]
    ])
  })

  it("splits a value with line breaks over lines", () => {
    expect(previewLines("{{ticket.description}}", values)).toEqual([
      [{ kind: "value", text: "One" }],
      [{ kind: "value", text: "Two" }]
    ])
  })

  it("collapses the blank lines an empty field leaves, and trims the ends", () => {
    expect(
      previewLines("\nA\n\n{{instructions}}\n\nB\n\n", values).map((line) =>
        line.map((part) => part.text).join("")
      )
    ).toEqual(["A", "", "B"])
  })
})
