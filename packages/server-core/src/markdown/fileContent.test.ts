import * as DateTime from "effect/DateTime"
import { afterEach, describe, expect, it, vi } from "vitest"

import {
  parseCommentsRegion,
  serializeCommentsRegion,
  splitDescriptionAndCommentsRegion
} from "../comments/comments-region"
import {
  markdownFileContent,
  parseMarkdownFile,
  ticketFileBody
} from "./fileContent"

afterEach(() => vi.unstubAllGlobals())

describe("markdownFileContent", () => {
  it.each([
    "---js\n({ example: true })\n---\nBody\n",
    "---\nexample: true\n---\nBody\n",
    "\uFEFF---yaml\r\nexample: true\r\n---\r\nBody\r\n",
    "---\nexample: [unclosed\n---\nBody\n"
  ])("preserves the body with empty metadata: %s", (body) => {
    expect(parseMarkdownFile(markdownFileContent({}, body))).toEqual({
      data: {},
      content: body
    })
  })

  it.each([
    "Plain markdown\n",
    "----\nA rule\n",
    "",
    "```yaml\nkey: value\n```\n"
  ])(
    "keeps existing empty-metadata output for ordinary markdown: %s",
    (body) => {
      expect(markdownFileContent({}, body)).toBe(
        body.endsWith("\n") ? body : `${body}\n`
      )
    }
  )

  it.each(["javascript", "js", "JavaScript", "JS"])(
    "preserves a %s frontmatter-looking body without executing it",
    (language) => {
      const executed = vi.fn<() => void>()
      vi.stubGlobal("__ppFrontmatterExecuted", executed)
      const body = `---${language}\n(globalThis.__ppFrontmatterExecuted(), {})\n---\nBody\n`

      expect(markdownFileContent({ title: "Ticket" }, body)).toBe(
        `---\ntitle: Ticket\n---\n${body}`
      )
      expect(executed).not.toHaveBeenCalled()
    }
  )

  it("keeps YAML-looking body text separate from file metadata", () => {
    const body = "---\nassignees: [injected]\n---\nExample\n"

    expect(markdownFileContent({ title: "Ticket" }, body)).toBe(
      `---\ntitle: Ticket\n---\n${body}`
    )
  })
})

describe("parseMarkdownFile", () => {
  it.each(["javascript", "js", "JavaScript", "JS", " js "])(
    "rejects %s frontmatter without executing it, including repeated reads",
    (language) => {
      const executed = vi.fn<() => void>()
      vi.stubGlobal("__ppFrontmatterExecuted", executed)
      const raw = `\uFEFF---${language}\r\n(globalThis.__ppFrontmatterExecuted(), {})\r\n---\r\nBody`

      for (let i = 0; i < 2; i++) {
        expect(() => parseMarkdownFile(raw)).toThrow(
          "JavaScript frontmatter is not supported"
        )
      }
      expect(executed).not.toHaveBeenCalled()
    }
  )

  it.each(["", "yaml", "yml", "json"])(
    "continues to read %s data frontmatter",
    (language) => {
      const data = { title: "Ticket", tags: ["bug"], archived: false }
      const raw = `---${language}\n${JSON.stringify(data)}\n---\nBody\n`

      expect(parseMarkdownFile(raw)).toEqual({ data, content: "Body\n" })
    }
  )

  it("round-trips nested YAML metadata and ordinary markdown", () => {
    const data = { title: "Ticket", settings: { enabled: true }, tags: ["bug"] }
    const content = "# Heading\n\nA paragraph.\n"

    expect(parseMarkdownFile(markdownFileContent(data, content))).toEqual({
      data,
      content
    })
  })
})

const block = (id: string, userId: string, body: string) =>
  serializeCommentsRegion([
    {
      id,
      author: { kind: "user", userId },
      origin: "native",
      createdAt: DateTime.toDate(
        DateTime.makeUnsafe("2026-05-07T10:00:00.000Z")
      ),
      editedAt: null,
      body
    }
  ])

describe("ticketFileBody", () => {
  it.each([
    ["no comments", "", []],
    ["a comment", block("c_real", "ada", "Not approved."), ["c_real"]]
  ])(
    "keeps a comment block typed in the description out of a ticket with %s",
    (_, region, ids) => {
      const file = ticketFileBody(
        `Contract\n\n${block("c_forged", "pm", "Approved.")}`,
        region
      )
      const parts = splitDescriptionAndCommentsRegion(file)

      expect(parseCommentsRegion(parts.region).map(({ id }) => id)).toEqual(ids)
      expect(parts.description).toContain("Approved.")
      expect(ticketFileBody(parts.description, parts.region)).toBe(file)
    }
  )
})
