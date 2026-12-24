import { describe, expect, it } from "vitest"

import { DescriptionLine, descriptionLines } from "./description"

describe("descriptionLines", () => {
  it("reads a ticket description as headings, tasks, bullets and text without markdown syntax", () => {
    const body = [
      "Agents call `get_ticket` and see **a card**.",
      "",
      '<block type="acceptance-criteria">',
      "",
      "## Acceptance criteria",
      "",
      "- [x] Uses the [spec](https://example.com)",
      "- [ ] Works in dark mode",
      "",
      "</block>",
      "",
      "1. Then ship it"
    ].join("\n")
    expect(descriptionLines(body)).toEqual([
      DescriptionLine.Text({ text: "Agents call get_ticket and see a card." }),
      DescriptionLine.Heading({ text: "Acceptance criteria" }),
      DescriptionLine.Task({ done: true, text: "Uses the spec" }),
      DescriptionLine.Task({ done: false, text: "Works in dark mode" }),
      DescriptionLine.Bullet({ text: "Then ship it" })
    ])
  })

  it("leaves out template items nobody filled in", () => {
    const body = ["## Steps", "1.", "2. Log in", "- [ ]", "-", "- [x] "].join(
      "\n"
    )
    expect(descriptionLines(body)).toEqual([
      DescriptionLine.Heading({ text: "Steps" }),
      DescriptionLine.Bullet({ text: "Log in" })
    ])
  })
})
