import { describe, expect, it } from "vitest"

import {
  diffDescription,
  type DescriptionDiff,
  type DiffElement
} from "./descriptionDiff"
import type { InlinePart } from "./inlineMarkdownDiff"

const block = (type: string, content: string) =>
  `<block type="${type}">\n\n${content}\n\n</block>`

const words = (parts: ReadonlyArray<InlinePart>) =>
  parts
    .map((part) =>
      part.span.kind === "break"
        ? "⏎"
        : part.span.kind === "mention"
          ? part.span.label
          : part.kind === "same"
            ? part.span.text
            : `${part.kind === "added" ? "+" : "-"}[${part.span.text}]`
    )
    .join("")

const summary = (element: DiffElement) => {
  switch (element.kind) {
    case "same":
      return ["same", element.markdown]
    case "unit":
      return [element.change, element.unit.kind, words(element.parts)]
    case "opaque":
      return [element.change, element.unit.kind]
    case "lines":
      return [
        "lines",
        element.groups.map((group) => [
          group.hunk?.index ?? null,
          group.lines.map((line) => words(line.parts))
        ])
      ]
    default:
      return [
        "list",
        element.items.map((item) => [
          item.change,
          item.hunk?.index ?? null,
          words(item.parts)
        ])
      ]
  }
}

const outline = (diff: DescriptionDiff) =>
  diff.sections.map((section) => [
    section.blockType,
    section.change,
    section.elements.map(summary)
  ])

describe("diffDescription", () => {
  it("finds nothing to highlight in an unchanged description", () => {
    const body = "# Goal\n\n- [ ] One\n- [ ] Two\n\nDone when shipped."
    expect(diffDescription(body, body)).toEqual({
      hunkCount: 0,
      sections: [
        {
          key: "prose-0",
          blockType: null,
          change: "same",
          elements: [{ kind: "same", key: "same-0", markdown: body }]
        }
      ]
    })
  })

  it("shows only the block when one is inserted inside hard-broken prose", () => {
    const from = [
      "Move between tickets with J and K.\\",
      "\\",
      "hello how is it going  \\",
      "\\",
      "\\",
      "en dit is nog een nieuwe ticket"
    ].join("\n")
    const to = [
      "Move between tickets with J and K.\\",
      "\\",
      "hello how is it going  \\",
      "\\",
      "",
      block(
        "expected-vs-actual",
        "## Expected vs actual\n\n**Expected:** test\n\n**Actual:** test"
      ),
      "",
      "\\",
      "en dit is nog een nieuwe ticket"
    ].join("\n")
    const diff = diffDescription(from, to)
    expect(diff.hunkCount).toBe(1)
    expect(outline(diff)).toEqual([
      [
        null,
        "same",
        [
          [
            "same",
            "Move between tickets with J and K.\\\n\\\nhello how is it going"
          ]
        ]
      ],
      [
        "expected-vs-actual",
        "added",
        [
          ["added", "heading", "+[Expected vs actual]"],
          ["added", "paragraph", "+[Expected:]+[ test]"],
          ["added", "paragraph", "+[Actual:]+[ test]"]
        ]
      ],
      [null, "same", [["same", "en dit is nog een nieuwe ticket"]]]
    ])
  })

  it("shows only the block when one is removed from between two paragraphs", () => {
    const diff = diffDescription(
      `First part\n\n${block("context", "## Context\n\nWhy")}\n\nSecond part`,
      "First part\n\nSecond part"
    )
    expect(outline(diff)).toEqual([
      [null, "same", [["same", "First part"]]],
      [
        "context",
        "removed",
        [
          ["removed", "heading", "-[Context]"],
          ["removed", "paragraph", "-[Why]"]
        ]
      ],
      [null, "same", [["same", "Second part"]]]
    ])
    expect(
      diff.sections[1]?.elements.map((element) =>
        element.kind === "unit" ? element.hunk : null
      )
    ).toEqual([
      { index: 0, tone: "removed" },
      { index: 0, tone: "removed" }
    ])
  })

  it("diffs an edited paragraph word by word", () => {
    expect(
      outline(
        diffDescription(
          "Users wait for the slow export.",
          "Users wait for the fast export."
        )
      )
    ).toEqual([
      [
        null,
        "modified",
        [["modified", "paragraph", "Users wait for the -[slow]+[fast] export."]]
      ]
    ])
  })

  it("highlights only the changed lines of a hard-broken paragraph", () => {
    expect(
      outline(
        diffDescription(
          "Intro line\\\n\\\nold detail here\\\nOutro line",
          "Intro line\\\n\\\nnew detail here\\\nOutro line"
        )
      )
    ).toEqual([
      [
        null,
        "modified",
        [
          [
            "lines",
            [
              [null, ["Intro line"]],
              [0, ["-[old]+[new] detail here"]],
              [null, ["Outro line"]]
            ]
          ]
        ]
      ]
    ])
  })

  it("renders a paragraph split from one whose lines all changed as one unit with its breaks", () => {
    expect(
      outline(diffDescription("alpha one\\\nbeta two", "alpha uno\\\nbeta dos"))
    ).toEqual([
      [
        null,
        "modified",
        [["modified", "paragraph", "alpha -[one]+[uno]⏎beta -[two]+[dos]"]]
      ]
    ])
  })

  it("shows a ticked checklist item as a change to that item alone", () => {
    const diff = diffDescription(
      "- [ ] Write tests\n- [ ] Ship",
      "- [x] Write tests\n- [ ] Ship"
    )
    const [list] = diff.sections[0]?.elements ?? []
    expect(list?.kind === "list" ? list.items : null).toEqual([
      expect.objectContaining({
        change: "modified",
        checkChanged: true,
        unit: expect.objectContaining({ checked: true }),
        hunk: { index: 0, tone: "changed" }
      }),
      expect.objectContaining({ change: "same", hunk: null })
    ])
  })

  it("treats renumbered ordered items as unchanged when one is inserted above them", () => {
    expect(
      outline(
        diffDescription("1. Plan\n2. Build", "1. Scope\n2. Plan\n3. Build")
      )
    ).toEqual([
      [
        null,
        "modified",
        [
          [
            "list",
            [
              ["added", 0, "+[Scope]"],
              ["same", null, "Plan"],
              ["same", null, "Build"]
            ]
          ]
        ]
      ]
    ])
  })

  it("keeps an unrelated replacement as a removal and an addition in one hunk", () => {
    const diff = diffDescription(
      "# Plan\n\nRewrite the importer",
      "# Plan\n\nDelete stale fixtures"
    )
    expect(outline(diff)).toEqual([
      [
        null,
        "modified",
        [
          ["same", "# Plan"],
          ["removed", "paragraph", "-[Rewrite the importer]"],
          ["added", "paragraph", "+[Delete stale fixtures]"]
        ]
      ]
    ])
    expect(diff.hunkCount).toBe(1)
  })

  it("tones a hunk that only removes as removed", () => {
    const [list] =
      diffDescription("- [ ] Keep\n- [ ] Drop", "- [ ] Keep").sections[0]
        ?.elements ?? []
    expect(
      list?.kind === "list" ? list.items.map((item) => item.hunk) : null
    ).toEqual([null, { index: 0, tone: "removed" }])
  })

  it("matches blocks by type and reports added and removed blocks whole", () => {
    expect(
      outline(
        diffDescription(
          `${block("context", "## Context\n\nWhy")}\n\n${block("out-of-scope", "## Out of scope\n\nMobile")}`,
          `${block("context", "## Context\n\nWhy")}\n\n${block("acceptance-criteria", "## Acceptance criteria\n\n- [ ] Works")}`
        )
      ).map(([type, change]) => [type, change])
    ).toEqual([
      ["context", "same"],
      ["out-of-scope", "removed"],
      ["acceptance-criteria", "added"]
    ])
  })

  it("numbers hunks in document order across sections", () => {
    const diff = diffDescription(
      `Intro\n\n${block("context", "## Context\n\nAlpha one\n\nB\n\nGamma one")}`,
      `Intro changed here\n\n${block("context", "## Context\n\nAlpha two\n\nB\n\nGamma two")}`
    )
    expect(diff.hunkCount).toBe(3)
    expect(
      diff.sections.flatMap((section) =>
        section.elements.flatMap((element) =>
          element.kind === "unit" ? [element.hunk.index] : []
        )
      )
    ).toEqual([0, 1, 2])
  })

  it("keeps tables, images and code as whole blocks", () => {
    expect(
      outline(
        diffDescription(
          "| Name | Value |\n| --- | --- |\n| A | old |\n\nSee ![old](https://example.com/a.png)",
          "| Name | Value |\n| --- | --- |\n| A | new |\n\nSee ![new](https://example.com/a.png)"
        )
      )
    ).toEqual([
      [
        null,
        "modified",
        [
          ["removed", "table"],
          ["removed", "media"],
          ["added", "table"],
          ["added", "media"]
        ]
      ]
    ])
  })

  it("keeps indented code blocks as code units instead of normalizing them as prose", () => {
    const body = "Intro\n\n    # shell comment\n    echo hi"
    const diff = diffDescription(body, body)
    expect(diff.hunkCount).toBe(0)
    expect(diff.sections[0]?.elements).toEqual([
      expect.objectContaining({
        kind: "same",
        markdown: "Intro\n\n    # shell comment\n    echo hi"
      })
    ])
  })

  it("surfaces changes to reference link definitions in the diff", () => {
    const diff = diffDescription(
      "[Spec][s]\n\n[s]: https://old.example",
      "[Spec][s]\n\n[s]: https://new.example"
    )
    expect(diff.hunkCount).toBe(1)
  })

  it("bounds pairing work when many unrelated paragraphs are replaced", () => {
    const from = Array.from({ length: 600 }, (_, i) => `old${i}`).join("\n\n")
    const to = Array.from({ length: 600 }, (_, i) => `new${i}`).join("\n\n")
    const diff = diffDescription(from, to)
    expect(diff.hunkCount).toBe(1)
  })
})
