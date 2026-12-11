import { describe, expect, it } from "vitest"

import { documentSections, parseUnits } from "./descriptionUnits"

describe("parseUnits", () => {
  it("splits markdown into headings, list items, quotes, code and paragraphs", () => {
    expect(
      parseUnits(
        [
          "## Goal",
          "Ship the thing",
          "across lines",
          "",
          "- [ ] Write tests",
          "- [x] Read docs",
          "  - nested note",
          "> Quoted",
          "> still quoted",
          "```ts",
          "const a = 1",
          "",
          "const b = 2",
          "```"
        ].join("\n")
      )
    ).toEqual([
      {
        kind: "heading",
        line: 0,
        level: 2,
        text: "Goal",
        markdown: "## Goal"
      },
      {
        kind: "paragraph",
        line: 1,
        text: "Ship the thing across lines",
        markdown: "Ship the thing across lines"
      },
      {
        kind: "task",
        line: 4,
        depth: 0,
        checked: false,
        text: "Write tests",
        markdown: "- [ ] Write tests"
      },
      {
        kind: "task",
        line: 5,
        depth: 0,
        checked: true,
        text: "Read docs",
        markdown: "- [x] Read docs"
      },
      {
        kind: "bullet",
        line: 6,
        depth: 1,
        text: "nested note",
        markdown: "  - nested note"
      },
      {
        kind: "quote",
        line: 7,
        text: "Quoted still quoted",
        markdown: "> Quoted still quoted"
      },
      {
        kind: "code",
        line: 9,
        markdown: "```ts\nconst a = 1\n\nconst b = 2\n```"
      }
    ])
  })

  it("drops hard breaks that lead or trail a paragraph and keeps the ones between lines", () => {
    expect(
      parseUnits(
        [
          "\\",
          "Move between tickets with J and K.\\",
          "\\",
          "hello how is it going  \\",
          "\\"
        ].join("\n")
      )
    ).toEqual([
      {
        kind: "paragraph",
        line: 0,
        text: "Move between tickets with J and K.\n\nhello how is it going",
        markdown:
          "Move between tickets with J and K.\\\n\\\nhello how is it going"
      }
    ])
    expect(parseUnits("\\\n\\")).toEqual([])
  })

  it("numbers ordered items by their place in the list rather than their marker", () => {
    expect(
      parseUnits("1. one\n1. two\n   - aside\n1. three").map((unit) =>
        unit.kind === "ordered" ? [unit.ordinal, unit.markdown] : unit.kind
      )
    ).toEqual([[1, "1. one"], [2, "2. two"], "bullet", [3, "3. three"]])
  })

  it("reads rules, setext headings, images and link definitions without leaking their syntax", () => {
    expect(
      parseUnits(
        [
          "Title",
          "===",
          "",
          "---",
          "",
          "See ![shot](https://example.com/a.png)",
          "",
          "[docs]: https://example.com"
        ].join("\n")
      ).map((unit) => [unit.kind, unit.markdown])
    ).toEqual([
      ["heading", "# Title"],
      ["rule", "---"],
      ["media", "See ![shot](https://example.com/a.png)"]
    ])
  })
})

describe("documentSections", () => {
  it("separates ticket blocks from prose and strips template hints inside blocks", () => {
    expect(
      documentSections(
        'Intro\n\n<block type="acceptance-criteria">\n\n## Acceptance criteria\n\n- [ ] {{A check someone can run}}\n\n</block>'
      ).map((section) => [
        section.blockType,
        section.units.map((unit) => unit.markdown)
      ])
    ).toEqual([
      [null, ["Intro"]],
      ["acceptance-criteria", ["## Acceptance criteria", "- [ ] "]]
    ])
  })
})
