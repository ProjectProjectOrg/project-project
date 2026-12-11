import { describe, expect, it } from "vitest"

import {
  diffDescription,
  diffInline,
  groupInlineLines,
  parseUnits,
  sameRunMarkdown,
  type DiffRun,
  type DiffSection
} from "./descriptionDiff"

const block = (type: string, content: string) =>
  `<block type="${type}">\n\n${content}\n\n</block>`

const hunks = (section: DiffSection | undefined) =>
  (section?.runs ?? []).filter(
    (run): run is Extract<DiffRun, { kind: "hunk" }> => run.kind === "hunk"
  )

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
          "3. Third",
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
      { kind: "heading", source: "## Goal", line: 0, level: 2, text: "Goal" },
      {
        kind: "paragraph",
        source: "Ship the thing\nacross lines",
        line: 1,
        text: "Ship the thing across lines"
      },
      {
        kind: "task",
        source: "- [ ] Write tests",
        line: 4,
        depth: 0,
        checked: false,
        text: "Write tests"
      },
      {
        kind: "task",
        source: "- [x] Read docs",
        line: 5,
        depth: 0,
        checked: true,
        text: "Read docs"
      },
      {
        kind: "bullet",
        source: "  - nested note",
        line: 6,
        depth: 1,
        text: "nested note"
      },
      {
        kind: "ordered",
        source: "3. Third",
        line: 7,
        depth: 0,
        marker: "3.",
        text: "Third"
      },
      {
        kind: "quote",
        source: "> Quoted\n> still quoted",
        line: 8,
        text: "Quoted still quoted"
      },
      {
        kind: "code",
        source: "```ts\nconst a = 1\n\nconst b = 2\n```",
        line: 10
      }
    ])
  })
})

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
})

describe("diffDescription", () => {
  it("finds nothing to highlight in an unchanged description", () => {
    const body = "# Goal\n\n- [ ] One\n- [ ] Two"
    expect(diffDescription(body, body)).toEqual({
      hunkCount: 0,
      sections: [
        {
          key: "markdown-0",
          blockType: null,
          change: "same",
          runs: [{ kind: "same", units: parseUnits(body) }]
        }
      ]
    })
  })

  it("never carries block tags into what it renders", () => {
    const diff = diffDescription(
      block("context", "## Context\n\nOld reason"),
      block("context", "## Context\n\nNew reason")
    )
    expect(diff.sections.map((section) => section.blockType)).toEqual([
      "context"
    ])
    expect(JSON.stringify(diff)).not.toMatch(/<\/?block/u)
  })

  it("diffs an edited paragraph word by word", () => {
    const [section] = diffDescription(
      "Users wait for the slow export.",
      "Users wait for the fast export."
    ).sections
    expect(hunks(section)[0]?.changes).toEqual([
      {
        change: "modified",
        from: expect.objectContaining({
          text: "Users wait for the slow export."
        }),
        unit: expect.objectContaining({
          text: "Users wait for the fast export."
        }),
        parts: [
          { kind: "same", span: { kind: "text", text: "Users wait for the " } },
          { kind: "removed", span: { kind: "text", text: "slow" } },
          { kind: "added", span: { kind: "text", text: "fast" } },
          { kind: "same", span: { kind: "text", text: " export." } }
        ]
      }
    ])
  })

  it("shows a ticked checklist item as a change to that item", () => {
    const [section] = diffDescription(
      "- [ ] Write tests\n- [ ] Ship",
      "- [x] Write tests\n- [ ] Ship"
    ).sections
    expect(section?.runs).toEqual([
      {
        kind: "hunk",
        index: 0,
        tone: "changed",
        changes: [
          expect.objectContaining({
            change: "modified",
            unit: expect.objectContaining({ kind: "task", checked: true }),
            parts: [
              { kind: "same", span: { kind: "text", text: "Write tests" } }
            ]
          })
        ]
      },
      { kind: "same", units: [expect.objectContaining({ text: "Ship" })] }
    ])
  })

  it("keeps an unrelated replacement as a removal and an addition", () => {
    const [section] = diffDescription(
      "# Plan\n\nRewrite the importer",
      "# Plan\n\nDelete stale fixtures"
    ).sections
    expect(hunks(section)[0]?.changes.map((change) => change.change)).toEqual([
      "removed",
      "added"
    ])
  })

  it("marks a hunk that only removes as removed", () => {
    const [section] = diffDescription(
      "- [ ] Keep\n- [ ] Drop",
      "- [ ] Keep"
    ).sections
    expect(hunks(section).map((hunk) => hunk.tone)).toEqual(["removed"])
  })

  it("matches blocks by type and reports added and removed blocks whole", () => {
    const diff = diffDescription(
      `${block("context", "## Context\n\nWhy")}\n\n${block("out-of-scope", "## Out of scope\n\nMobile")}`,
      `${block("context", "## Context\n\nWhy")}\n\n${block("acceptance-criteria", "## Acceptance criteria\n\n- [ ] Works")}`
    )
    expect(
      diff.sections.map((section) => [section.blockType, section.change])
    ).toEqual([
      ["context", "same"],
      ["out-of-scope", "removed"],
      ["acceptance-criteria", "added"]
    ])
    expect(hunks(diff.sections[1]).map((hunk) => hunk.tone)).toEqual([
      "removed"
    ])
    expect(
      hunks(diff.sections[2])[0]?.changes.map((change) => change.change)
    ).toEqual(["added", "added"])
  })

  it("numbers hunks in document order across sections", () => {
    const diff = diffDescription(
      `Intro\n\n${block("context", "## Context\n\nA\n\nB\n\nC")}`,
      `Intro changed here\n\n${block("context", "## Context\n\nA2\n\nB\n\nC2")}`
    )
    expect(diff.hunkCount).toBe(3)
    expect(
      diff.sections.flatMap((section) =>
        hunks(section).map((hunk) => hunk.index)
      )
    ).toEqual([0, 1, 2])
  })

  it("keeps GFM tables and image-bearing paragraphs on whole-block Markdown diffs", () => {
    const [tableSection] = diffDescription(
      "| Name | Value |\n| --- | --- |\n| A | old |",
      "| Name | Value |\n| --- | --- |\n| A | new |"
    ).sections
    expect(
      hunks(tableSection)[0]?.changes.map((c) => [c.change, c.unit.kind])
    ).toEqual([
      ["removed", "table"],
      ["added", "table"]
    ])

    const [imageSection] = diffDescription(
      "See ![old](https://example.com/a.png) here",
      "See ![new](https://example.com/a.png) here"
    ).sections
    expect(hunks(imageSection)[0]?.changes.map((c) => c.change)).toEqual([
      "removed",
      "added"
    ])
  })

  it("preserves markdown hard line breaks inside modified paragraphs", () => {
    const [section] = diffDescription(
      "Move between tickets with J and K.",
      [
        "Move between tickets with J and K.\\",
        "\\",
        "hello how is it going  \\",
        "\\",
        "\\",
        "en dit is nog een nieuwe ticket"
      ].join("\n")
    ).sections
    expect(hunks(section)[0]?.changes).toEqual([
      expect.objectContaining({
        change: "modified",
        parts: [
          {
            kind: "same",
            span: { kind: "text", text: "Move between tickets with J and K." }
          },
          { kind: "added", span: { kind: "break" } },
          { kind: "added", span: { kind: "break" } },
          {
            kind: "added",
            span: { kind: "text", text: "hello how is it going" }
          },
          { kind: "added", span: { kind: "break" } },
          { kind: "added", span: { kind: "break" } },
          { kind: "added", span: { kind: "break" } },
          {
            kind: "added",
            span: { kind: "text", text: "en dit is nog een nieuwe ticket" }
          }
        ]
      })
    ])

    expect(parseUnits("First  \nSecond\\")).toEqual([
      expect.objectContaining({
        kind: "paragraph",
        text: "First\nSecond\\"
      })
    ])
  })

  it("handles long paragraphs within the alignment budget without failing", () => {
    const prefix = Array.from({ length: 3000 }, (_, i) => `word${i}`).join(" ")
    const parts = diffInline(`${prefix} old tail`, `${prefix} new tail`)
    expect(parts.filter((part) => part.kind !== "same")).toEqual([
      { kind: "removed", span: { kind: "text", text: "old" } },
      { kind: "added", span: { kind: "text", text: "new" } }
    ])

    const a = Array.from({ length: 700 }, (_, i) => `left${i}`).join(" ")
    const b = Array.from({ length: 700 }, (_, i) => `right${i}`).join(" ")
    const coarse = diffInline(a, b)
    expect(coarse.some((part) => part.kind === "removed")).toBe(true)
    expect(coarse.some((part) => part.kind === "added")).toBe(true)
  })
})

describe("groupInlineLines", () => {
  it("bars only changed lines and blank lines between them, leaving unchanged leading lines unbarred", () => {
    const parts = diffInline(
      "Move between tickets with J and K.",
      "Move between tickets with J and K.\n\nhello how is it going\n\n\nen dit is nog een nieuwe ticket"
    )
    expect(groupInlineLines(parts)).toEqual([
      {
        changed: false,
        tone: "changed",
        lines: [
          [
            {
              kind: "same",
              span: {
                kind: "text",
                text: "Move between tickets with J and K."
              }
            }
          ],
          []
        ]
      },
      {
        changed: true,
        tone: "changed",
        lines: [
          [
            {
              kind: "added",
              span: { kind: "text", text: "hello how is it going" }
            }
          ],
          [],
          [],
          [
            {
              kind: "added",
              span: { kind: "text", text: "en dit is nog een nieuwe ticket" }
            }
          ]
        ]
      }
    ])
  })

  it("returns null for single-line diffs or when every line changed, and tones removed-only groups as removed", () => {
    expect(groupInlineLines(diffInline("old text", "new text"))).toBeNull()
    expect(groupInlineLines(diffInline("a\nb", "a2\nb2"))).toBeNull()
    expect(
      groupInlineLines(diffInline("keep\ndrop this", "keep\n"))?.map(
        (group) => [group.changed, group.tone]
      )
    ).toEqual([
      [false, "changed"],
      [true, "removed"]
    ])
  })
})

describe("sameRunMarkdown", () => {
  it("keeps list items together and separates other blocks", () => {
    expect(sameRunMarkdown(parseUnits("# Title\n\n- a\n- b\n\nAfter"))).toBe(
      "# Title\n\n- a\n- b\n\nAfter"
    )
  })
})
