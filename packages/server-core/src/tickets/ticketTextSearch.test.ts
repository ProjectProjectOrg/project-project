import { describe, expect, it } from "vitest"

import { parseMarkdownFile } from "../markdown/fileContent"
import { matchTicketText, rawTextFilter, searchWords } from "./ticketTextSearch"

const body = [
  "## Context",
  "",
  "The sprint header flickers when the context menu opens.",
  "",
  "<!-- comments:start -->",
  "<!-- comment:c_1 -->",
  "---",
  "author:",
  "  kind: user",
  "  userId: u_1",
  "origin: native",
  "createdAt: '2026-11-06T12:55:06.533Z'",
  "---",
  "Repro on [Wouter](mention:user/u_2) staging with a cold cache.",
  "<!-- comments:end -->"
].join("\n")

const match = (query: string, title = "Header polish") =>
  matchTicketText({ title, body }, searchWords(query))

const markup = [
  '<block type="context">',
  "",
  "See [PR](https://github.com/x) from [Wouter](mention:user/u_2).",
  "",
  "</block>"
].join("\n")

const matchMarkup = (query: string) =>
  matchTicketText({ title: "Header polish", body: markup }, searchWords(query))

const code = (body: string) =>
  matchTicketText({ title: "Header polish", body }, searchWords("__init__"))

describe("matchTicketText", () => {
  it("prefers a body line over a heading with the same words", () => {
    expect(match("context")).toMatchObject({
      where: "description",
      snippet: {
        text: "The sprint header flickers when the context menu opens."
      }
    })
  })

  it("reports the comment author and the matched range", () => {
    expect(match("staging")).toMatchObject({
      where: "comment",
      author: { kind: "user", userId: "u_1" },
      snippet: {
        text: "Repro on @Wouter staging with a cold cache.",
        ranges: [[17, 24]]
      }
    })
  })

  it("matches words spread over the title, description and comments", () => {
    expect(match("polish flickers cache")).not.toBeNull()
  })

  it("ranks a full title match above body matches", () => {
    expect(match("header", "Header polish")?.where).toBe("title")
  })

  it("matches words only from their start", () => {
    expect(match("licker")).toBeNull()
    expect(match("flick")).not.toBeNull()
  })

  it("ignores comment metadata", () => {
    expect(match("native")).toBeNull()
  })

  it("ignores block tags, mention targets and words inside link urls", () => {
    for (const query of ["type", "block", "u_2", "github", "https"]) {
      expect(matchMarkup(query)).toBeNull()
    }
  })

  it("finds a ticket by the start of a link's url and shows the link's line", () => {
    for (const query of ["http://GitHub.com/", "polish http://GitHub.com/"]) {
      expect(matchMarkup(query)).toMatchObject({
        where: "description",
        snippet: { text: "See PR from @Wouter.", ranges: [] }
      })
    }
  })

  it("finds a ticket by a link url written with markdown escapes", () => {
    const result = matchTicketText(
      { title: "Header polish", body: "[PR](https://x.example/a?b=1\\&c=2)" },
      searchWords("https://x.example/a?b=1&c=2")
    )
    expect(result).toMatchObject({ where: "description" })
  })

  it("ranks visible text above a link url", () => {
    const url = "https://github.com/x"
    const result = matchTicketText(
      {
        title: "Header polish",
        body: `[PR](${url})\n\nMirrored at ${url} too.`
      },
      searchWords(url)
    )
    expect(result).toMatchObject({
      snippet: { text: "Mirrored at https://github.com/x too." }
    })
  })

  it("matches code text literally", () => {
    expect(code("Call `__init__` first.")).toMatchObject({
      snippet: { text: "Call __init__ first." }
    })
    expect(code("```py\ndef __init__(self):\n```")).toMatchObject({
      snippet: { text: "def __init__(self):" }
    })
    expect(
      matchTicketText(
        { title: "", body: "prefix`__init__`suffix" },
        searchWords("prefix__init__suffix")
      )
    ).toMatchObject({
      snippet: { text: "prefix__init__suffix" }
    })
  })

  it("matches visible link text", () => {
    expect(matchMarkup("pr")).toMatchObject({
      where: "description",
      snippet: { text: "See PR from @Wouter." }
    })
  })

  it("centres long lines on the first match", () => {
    const long = `${"word ".repeat(60)}needle ${"tail ".repeat(30)}`
    const result = matchTicketText(
      { title: "", body: long },
      searchWords("needle")
    )
    expect(result).toMatchObject({ where: "description" })
    if (result?.where !== "description") return
    const [[from, to]] = result.snippet.ranges
    expect(result.snippet.text.slice(from, to)).toBe("needle")
    expect(result.snippet.text.startsWith("…")).toBe(true)
  })
})

describe("rawTextFilter", () => {
  const file = (title: string, content: string) =>
    `---\nid: T-1\ntitle: ${title}\nstatus: todo\ntype: null\n---\n${content}`
  const cases: ReadonlyArray<readonly [string, string]> = [
    [file("Formatting", "**perf**authentication"), "perfauthentication"],
    [file("Mention", "Ask [Luuk](mention:user/u_1)."), "@luuk"],
    [file("Link", "perf[render](https://example.com)ing"), "perfrendering"],
    [file('"\\u0063ache"', "Description"), "cache"],
    [file("'It''s done'", "Body"), "it's done"],
    [file("Code", "`git`hub"), "github"],
    [file("Code link", "`[a](b)`c"), "[a](b)c"],
    [file("Underscores", "__x__y"), "xy"],
    [file("Image", "![alt](https://example.com/a.png)text"), "alttext"],
    [
      file("Url", "See [docs](https://example.com/guide)."),
      "https://example.com/guide"
    ],
    [file("a long\n  wrapped title", "Body"), "wrapped"],
    [file("Heading", "# Hello world"), "hello"],
    [file("Checkbox", "- [x] done item"), "done"],
    [file("Backticks", "``x`"), "x"],
    [file("Lines", "first `line\nsecond` line"), "second"],
    [`\uFEFF${file("Bom", "byte order")}`, "order"],
    [file("Crlf", "carriage\r\nreturn").replaceAll("\n", "\r\n"), "return"],
    [file("Comments", body), "wouter"],
    [file("Comments", body), "@wouter"],
    [file("Comments", body), "flickers cold"],
    [file("Kelvin", "\u212Aey points"), "key"],
    [file("Accents", "Café **crème**"), "crème"],
    [file("Snake", "Call `snake_case` here"), "snake_case"],
    [file("Code link", "`[a](bc)d`"), "bc"],
    [file("Code link", "`[x](y`z)"), "yz"],
    [file(">-\n  A long folded\n  title that wraps", "Body"), "wraps"],
    [file("'Sub-tickets: let tickets be parents'", "Body"), "parents"],
    [file('"Quoted title"', "Body"), "quoted"],
    [file("Example", "**Ο**Σ"), "ος"],
    [file("Example", "`x``\ncaf**é**"), "café"],
    [file("Example", "[`cache](target)miss"), "cachemiss"],
    [file("Example", "`[a](b`c[`d](e)f"), "df"],
    [file("Example", "# `ΟΣΑ"), "ος"],
    [file("Example", "- [ ] `ΟΣΑ"), "ος"],
    [file("Example", "# `cachemissx"), "cachemiss"]
  ]

  it.each(cases)(
    "never rejects a ticket the matcher finds: %j %j",
    (raw, query) => {
      const words = searchWords(query)
      const { data, content } = parseMarkdownFile(raw)
      const match = matchTicketText(
        { title: String(data.title), body: content },
        words
      )
      expect(match).not.toBeNull()
      expect(rawTextFilter(words)(raw)).toBe(true)
    }
  )

  it("rejects a plain ticket without the words, before any parsing", () => {
    expect(
      rawTextFilter(["github"])(file("Sprint header", "The header flickers."))
    ).toBe(false)
    expect(
      rawTextFilter(["zzqx"])(file("Sprint header", "**bold** and `code`"))
    ).toBe(false)
  })
})
