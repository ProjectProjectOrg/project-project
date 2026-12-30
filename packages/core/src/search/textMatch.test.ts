import * as Schema from "effect/Schema"
import { describe, expect, it } from "vitest"

import { parseMarkdownFile } from "../markdown/fileContent"
import { matchText, rawTextFilter, searchWords } from "./textMatch"

const decodeTitle = Schema.decodeUnknownSync(Schema.String)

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
  matchText({ title, body }, searchWords(query))

const markup = [
  '<block type="context">',
  "",
  "See [PR](https://github.com/x) from [Wouter](mention:user/u_2).",
  "",
  "</block>"
].join("\n")

const matchMarkup = (query: string) =>
  matchText({ title: "Header polish", body: markup }, searchWords(query))

const code = (body: string) =>
  matchText({ title: "Header polish", body }, searchWords("__init__"))

const inBody = (body: string) =>
  matchText({ title: "", body }, searchWords('"cold cache"'))

const score = (title: string, query: string) =>
  matchText({ title, body: "" }, searchWords(query))?.score ?? 0

describe("matchText", () => {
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

  it.each([
    ["creme", "Order the crème brûlée"],
    ["crème", "Order the creme brulee"],
    ["crème", "Order the cre\u0300me"],
    ["doesn't", "It doesn’t load"]
  ])("ignores accents and curly apostrophes: %s in %s", (query, body) => {
    const result = matchText({ title: "", body }, searchWords(query))
    expect(result).toMatchObject({ where: "description" })
    if (result?.where !== "description") return
    const [[from, to]] = result.snippet.ranges
    expect(result.snippet.text.slice(from, to)).toHaveLength(query.length)
  })

  it("matches words only from their start", () => {
    expect(match("licker")).toBeNull()
    expect(match("flick")).not.toBeNull()
  })

  it("keeps the words of a quoted phrase together", () => {
    expect(match('"cold cache"')?.where).toBe("comment")
    expect(match("polish “context menu")?.where).toBe("description")
    expect(match('"cache cold"')).toBeNull()
    expect(inBody("Repro with a cold\ncache here")).toMatchObject({
      snippet: { text: "Repro with a cold cache here" }
    })
    expect(inBody("- It is cold\n- cache is empty")).toBeNull()
  })

  it("ranks whole words above word starts, and a phrase above both", () => {
    expect(score("Move to rust", "rust")).toBeGreaterThan(
      score("Rusty nails", "rust")
    )
    expect(score("A cold cache", "cold cache")).toBeGreaterThan(
      score("A cache gone cold", "cold cache")
    )
  })

  it("ranks a comment with every word above a description with some", () => {
    const comment = match("cold cache", "Staging")
    const description = matchText(
      { title: "Staging", body: "It is cold.\n\nClear the cache." },
      searchWords("cold cache")
    )
    expect(comment?.score).toBeGreaterThan(description?.score ?? 0)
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
    const result = matchText(
      { title: "Header polish", body: "[PR](https://x.example/a?b=1\\&c=2)" },
      searchWords("https://x.example/a?b=1&c=2")
    )
    expect(result).toMatchObject({ where: "description" })
  })

  it("ranks visible text above a link url", () => {
    const url = "https://github.com/x"
    const result = matchText(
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
      matchText(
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
    const result = matchText({ title: "", body: long }, searchWords("needle"))
    expect(result).toMatchObject({ where: "description" })
    if (result?.where !== "description") return
    const [[from, to]] = result.snippet.ranges
    expect(result.snippet.text.slice(from, to)).toBe("needle")
    expect(result.snippet.text.startsWith("…")).toBe(true)
  })
})

it("shows the place in a long paragraph where the words sit together", () => {
  const body = `The cold start is slow. ${"filler ".repeat(30)}\nthen the cold cache bites`
  expect(
    matchText({ title: "", body }, searchWords("cold cache"))
  ).toMatchObject({
    snippet: { text: expect.stringContaining("the cold cache bites") }
  })
})

const file = (title: string, content: string) =>
  `---\nid: T-1\ntitle: ${title}\nstatus: todo\ntype: null\n---\n${content}`

describe("rawTextFilter", () => {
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
    [file("a long\n  wrapped title", "Body"), '"long wrapped"'],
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
    [file("Angstrom", "\u212Bngstrom"), "angstrom"],
    [file("Accents", "Café **crème**"), "crème"],
    [file("Accents", "Café **crème**"), "cafe creme"],
    [file("Accents", "Cafe\u0301 cr**è**me"), "café creme"],
    [file("Empty image", "a*![](i.png)*b"), "ab"],
    [file("Hyphen", "drag**-lïst**"), "drag-list"],
    [file("Crème brûlée", "Body"), "brulee"],
    [file("Apostrophe", "It doesn’t load"), "doesn't"],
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
      const match = matchText(
        { title: decodeTitle(data.title), body: content },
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
