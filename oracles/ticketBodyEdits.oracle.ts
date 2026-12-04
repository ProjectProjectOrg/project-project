/*
This oracle owns the promise that an agent's `edits` change exactly what
they name in a ticket description, checked on the result of
`applyTicketBodyEdits(body, edits)`, and that a description's named blocks
survive `parseTicketBlocks` and `serializeTicketBlocks`. It owns
`packages/shared/src/tickets/bodyEdits.ts` and the block parser and
serializer in `blocks.ts`.

```ts
applyTicketBodyEdits(body, [{ kind: "replace", oldText, newText }]) // → body with its one match replaced, the rest byte for byte
applyTicketBodyEdits(body, [{ kind: "append", text }]) // → body, a blank line, then text
applyTicketBodyEdits(body, [{ kind: "replace_block", type: "a", content }]) // → only block a's content changes
applyTicketBodyEdits(body, [ok, missing, ok]) // → fails { index: 1, NoMatch }, nothing applied
parseTicketBlocks(serializeTicketBlocks(parseTicketBlocks(body))) // → parseTicketBlocks(body)
```

Where is a block not a block? Inside a code fence or an HTML comment the
opener is text, and an opener followed by another opener before its
`</block>` opens nothing, so `replace_block` on that type finds no block.

Three parts decide every result. The scan: a line-by-line walk that tracks
whether it is inside a fence or a comment, and pairs each opener outside
them with the next `</block>`. The match: `replace` counts exact,
non-overlapping occurrences after CRLF becomes LF. The markup check: when
the body's blocks were well formed before the edits, each edit's result
must still be well formed.

B1, for every body and `replace`, a single match is replaced literally,
`replaceAll` replaces every match, no match fails with `NoMatch`, and more
than one without `replaceAll` fails with `MultipleMatches` and the count
(`Tools.ts`: "replaces exact text (it must match once, or set
`replaceAll`)"; `bodyEdits.test.ts` "ticks one checkbox and leaves the rest
of the body byte for byte"). B2, for every body and `append`, the result is
the body without trailing whitespace, a blank line, and the text without
leading or trailing blank lines; a blank body gives just the text
(`bodyEdits.test.ts` "appends after the existing content", "keeps the
indentation of inserted code"). B3, for every body and `replace_block`, it
replaces the content of the one non-synced block of that type outside code,
padded by a blank line on each side, and otherwise fails with
`BlockNotFound`, `BlockAmbiguous` with the count, or `BlockSynced`
(`Tools.ts`: "replaces the content of the one named block of that type
… synced blocks can't be replaced"). B4, edits run in order; the first
failure names its index and nothing is applied; when the body's markup was
well formed, an edit that breaks it fails with `BlockMarkup` naming the first
issue (`Tools.ts`: "If any edit fails, nothing is saved"; `bodyEdits.test.ts`
"names the edit that breaks block markup"). B5, for every body, serializing
the parsed blocks and parsing again gives the same blocks, and parsing gives
the markdown between blocks with blank lines trimmed and each block's
content with blank lines trimmed (decision by Luuk Munneke, GitHub
Atchferox, 2026-12-04).

How the oracle knows. The model walks the lines itself with the scan above
and computes each edit's outcome by string splitting. The histories build
bodies from lines that collide: openers of two types, a synced opener, an
indented opener, a malformed opener, closers, backtick and tilde fences,
comment openers and closers, checkboxes and blank lines, joined by LF or
CRLF. The driver records the result or the failure, with the index, the
count or the issue, and the check compares it with the model.

Limits. Bodies are built from a fixed set of lines, so openers with other
attributes are not generated. Text edits inside a synced block are stored as written; whether they
should be refused is undecided.
*/
import {
  type ConstructedHistory,
  differs,
  oracleProperty,
  pass,
  violation
} from "@tanstack/oracles"
import * as Result from "effect/Result"
import fc from "fast-check"

import type { TicketBodyEdit } from "../packages/shared/src/tickets/bodyEdits"

// Production loads inside the driver, so a module that fails to load is a
// recorded failure rather than a file that never runs.
const bodyEdits = () => import("../packages/shared/src/tickets/bodyEdits")
const blocks = () => import("../packages/shared/src/tickets/blocks")

const LINES = [
  "text",
  "- [ ] item",
  "- [x] done",
  "",
  "   ",
  '<block type="a">',
  '<block type="b">',
  '<block type="a" sync>',
  '  <block type="b">',
  '<block type="a" >',
  '<block type="Bad">',
  "</block>",
  "```",
  "````",
  "```ts",
  "``` x",
  "~~~",
  "<!--",
  "-->",
  "<!-- note -->",
  "<!-->"
] as const

const OLD_TEXTS = [
  "text",
  "- [ ] item",
  "</block>",
  '<block type="a">',
  "```",
  "<!--",
  "missing",
  "\r\ntext"
] as const
const NEW_TEXTS = [
  "",
  "changed",
  "</block>",
  '<block type="b">',
  "```",
  "x\ny",
  "$&",
  "a\r\nb",
  '<block type="Bad">',
  "<block foo>",
  '<block type="a" foo>',
  '<block type="b">\n\nB\n\n</block>'
] as const
const APPEND_TEXTS = [
  "more",
  '<block type="c">\n\nC\n\n</block>',
  "\n\n  indented\n",
  '<block type="c">',
  "\r\nline\r\n"
] as const
const CONTENTS = [
  "",
  "new",
  "  code\n",
  "</block>",
  "x\n\ny",
  "\n\n",
  "a\r\nb",
  '<block type="b">'
] as const

type EditHistory =
  | Readonly<{
      kind: "replace"
      oldText: (typeof OLD_TEXTS)[number]
      newText: (typeof NEW_TEXTS)[number]
      replaceAll: boolean | null
    }>
  | Readonly<{ kind: "append"; text: (typeof APPEND_TEXTS)[number] }>
  | Readonly<{
      kind: "replace_block"
      type: "a" | "b" | "c"
      content: (typeof CONTENTS)[number]
    }>

type History = Readonly<{
  lines: ReadonlyArray<(typeof LINES)[number]>
  crlf: boolean
  edits: ReadonlyArray<EditHistory>
}>

const editArbitrary = fc.oneof(
  fc.record({
    kind: fc.constant("replace" as const),
    oldText: fc.constantFrom(...OLD_TEXTS),
    newText: fc.constantFrom(...NEW_TEXTS),
    replaceAll: fc.constantFrom(true, false, null)
  }),
  fc.record({
    kind: fc.constant("append" as const),
    text: fc.constantFrom(...APPEND_TEXTS)
  }),
  fc.record({
    kind: fc.constant("replace_block" as const),
    type: fc.constantFrom("a" as const, "b" as const, "c" as const),
    content: fc.constantFrom(...CONTENTS)
  })
)

const arbitrary = fc.record({
  lines: fc.array(fc.constantFrom(...LINES), { maxLength: 10 }),
  crlf: fc.boolean(),
  edits: fc.array(editArbitrary, { minLength: 1, maxLength: 4 })
})

const bodyOf = (history: History) =>
  history.lines.join(history.crlf ? "\r\n" : "\n")

const toEdit = (edit: EditHistory) => {
  const shaped: TicketBodyEdit =
    edit.kind === "replace"
      ? {
          kind: "replace",
          oldText: edit.oldText,
          newText: edit.newText,
          ...(edit.replaceAll === null ? {} : { replaceAll: edit.replaceAll })
        }
      : edit
  return shaped
}

// The model. The block format, as the server instructions and
// `formatTicketBlock` write it: an opener line `<block type="key">` or
// `<block type="key" sync>`, indented at most three spaces, a closer line
// `</block>`, and nothing inside a code fence or an HTML comment counts.
const OPENER =
  /^ {0,3}<block\s+type="([a-z0-9]+(?:-[a-z0-9]+)*)"(\s+sync)?\s*>\s*$/
const CLOSER = /^ {0,3}<\/block>\s*$/
const LOOKS_LIKE_OPENER = /^ {0,3}<block\b/
const FENCE = /^ {0,3}(`{3,}|~{3,})/
const COMMENT = "comment"

const lf = (text: string) =>
  text.replaceAll("\r\n", "\n").replaceAll("\r", "\n")

// Where the walk is after a line: in a fence (its marker), in a comment, or
// in plain markdown (null).
const after = (line: string, state: string | null) => {
  if (state === COMMENT) return line.includes("-->") ? null : COMMENT
  if (state !== null) {
    const fence = FENCE.exec(line)
    const closes =
      fence !== null &&
      fence[1][0] === state[0] &&
      fence[1].length >= state.length &&
      line.slice(fence.index + fence[0].length).trim() === ""
    return closes ? null : state
  }
  const comment = /^ {0,3}<!--/.exec(line)
  if (comment !== null && !line.slice(comment[0].length - 2).includes("-->"))
    return COMMENT
  return FENCE.exec(line)?.[1] ?? null
}

// The closer that pairs with an opener: the next one outside code, unless
// another opener comes first.
const closerOf = (lines: ReadonlyArray<string>, open: number) => {
  let state: string | null = null
  for (let i = open + 1; i < lines.length; i++) {
    if (state === null && CLOSER.test(lines[i])) return i
    if (state === null && OPENER.test(lines[i])) return null
    state = after(lines[i], state)
  }
  return null
}

type Span = Readonly<{
  open: number
  close: number
  type: string
  sync: boolean
}>

const spansOf = (lines: ReadonlyArray<string>) => {
  const spans: Array<Span> = []
  let state: string | null = null
  for (let i = 0; i < lines.length; i++) {
    const opener = state === null ? OPENER.exec(lines[i]) : null
    const close = opener === null ? null : closerOf(lines, i)
    if (opener !== null && close !== null) {
      spans.push({
        open: i,
        close,
        type: opener[1],
        sync: opener[2] !== undefined
      })
      i = close
      continue
    }
    state = after(lines[i], state)
  }
  return spans
}

type Issue = Readonly<{ line: number; code: string; source: string }>

// Well-formed markup: openers and closers outside code pair up without
// nesting, and every line that starts like an opener is one.
const issuesOf = (body: string) => {
  const lines = body.split("\n")
  const issues: Array<Issue> = []
  const open: Array<number> = []
  let state: string | null = null
  const issue = (index: number, code: string) =>
    issues.push({ line: index + 1, code, source: lines[index].trim() })
  lines.forEach((line, index) => {
    if (state === null) {
      if (OPENER.test(line)) {
        if (open.length > 0) issue(index, "nested")
        open.push(index)
      } else if (CLOSER.test(line)) {
        if (open.pop() === undefined) issue(index, "stray_close")
      } else if (LOOKS_LIKE_OPENER.test(line)) {
        const quoted = /^ {0,3}<block\s+type="([^"]*)"/.exec(line)
        issue(
          index,
          quoted !== null && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(quoted[1])
            ? "invalid_type"
            : "malformed_open"
        )
      }
    }
    state = after(line, state)
  })
  for (const index of open) issue(index, "unclosed")
  return issues.toSorted((a, b) => a.line - b.line)
}

const blankTrimmed = (lines: ReadonlyArray<string>) => {
  let start = 0
  let end = lines.length
  while (start < end && lines[start].trim() === "") start++
  while (end > start && lines[end - 1].trim() === "") end--
  return lines.slice(start, end)
}

type Outcome =
  | Readonly<{ ok: string }>
  | Readonly<{ index: number; failure: string; count?: number; issue?: Issue }>

type Step =
  | Readonly<{ kind: "ok"; body: string }>
  | Readonly<{ kind: "fail"; failure: string; count?: number }>

const stepOf = (body: string, edit: EditHistory) => {
  if (edit.kind === "replace") {
    const oldText = lf(edit.oldText)
    const count = body.split(oldText).length - 1
    if (count === 0) return { kind: "fail", failure: "NoMatch" } satisfies Step
    if (count > 1 && edit.replaceAll !== true)
      return { kind: "fail", failure: "MultipleMatches", count } satisfies Step
    return {
      kind: "ok",
      body: body.split(oldText).join(lf(edit.newText))
    } satisfies Step
  }
  if (edit.kind === "append") {
    const text = blankTrimmed(lf(edit.text).split("\n")).join("\n")
    const head = body.trimEnd()
    return {
      kind: "ok",
      body: head === "" ? text : `${head}\n\n${text}`
    } satisfies Step
  }
  const lines = body.split("\n")
  const matches = spansOf(lines).filter((span) => span.type === edit.type)
  if (matches.length === 0)
    return { kind: "fail", failure: "BlockNotFound" } satisfies Step
  if (matches.length > 1)
    return {
      kind: "fail",
      failure: "BlockAmbiguous",
      count: matches.length
    } satisfies Step
  const [span] = matches
  if (span.sync) return { kind: "fail", failure: "BlockSynced" } satisfies Step
  const content = blankTrimmed(lf(edit.content).split("\n"))
  const inner = content.length === 0 ? [""] : ["", ...content, ""]
  return {
    kind: "ok",
    body: [
      ...lines.slice(0, span.open + 1),
      ...inner,
      ...lines.slice(span.close)
    ].join("\n")
  } satisfies Step
}

const expectedOutcome = (history: History) => {
  let body = lf(bodyOf(history))
  const checksMarkup = issuesOf(body).length === 0
  let failed: Outcome | undefined
  for (const [index, edit] of history.edits.entries()) {
    const step = stepOf(body, edit)
    if (step.kind === "fail") {
      failed = {
        index,
        failure: step.failure,
        ...(step.count === undefined ? {} : { count: step.count })
      }
      break
    }
    const [issue] = checksMarkup ? issuesOf(step.body) : []
    if (issue !== undefined) {
      failed = { index, failure: "BlockMarkup", issue }
      break
    }
    body = step.body
  }
  const outcome: Outcome = failed ?? { ok: body }
  return outcome
}

type Segment =
  | Readonly<{ markdown: string }>
  | Readonly<{ block: string; content: string; sync: boolean }>

const expectedSegments = (history: History) => {
  const lines = lf(bodyOf(history)).split("\n")
  const segments: Array<Segment> = []
  let from = 0
  const markdown = (to: number) => {
    const text = blankTrimmed(lines.slice(from, to)).join("\n")
    if (text !== "") segments.push({ markdown: text })
  }
  for (const span of spansOf(lines)) {
    markdown(span.open)
    segments.push({
      block: span.type,
      content: blankTrimmed(lines.slice(span.open + 1, span.close)).join("\n"),
      sync: span.sync
    })
    from = span.close + 1
  }
  markdown(lines.length)
  return segments
}

// The states the laws need, read off the plan.
const lineStates = (history: History) => {
  const lines = lf(bodyOf(history)).split("\n")
  const spans = spansOf(lines)
  const openersInCode =
    lines.filter((line) => OPENER.test(line)).length > spans.length
  return [
    ...(openersInCode ? ["an opener that opens no block"] : []),
    ...(spans.some((span) => span.sync) ? ["a synced block"] : []),
    ...(issuesOf(lf(bodyOf(history))).length > 0 ? ["malformed markup"] : [])
  ]
}

const commentClosedBeforeBlock = (history: History) => {
  const lines = lf(bodyOf(history)).split("\n")
  const [first] = spansOf(lines)
  return (
    first !== undefined &&
    lines.slice(0, first.open).some((line) => /^ {0,3}<!--/.test(line))
  )
}

const editStates = (history: History) => {
  const outcome = expectedOutcome(history)
  return [
    ...lineStates(history),
    ...(commentClosedBeforeBlock(history)
      ? ["a comment closed before a block"]
      : []),
    ...("issue" in outcome && outcome.issue !== undefined
      ? [outcome.issue.code]
      : []),
    ...("ok" in outcome ? ["all edits applied"] : [outcome.failure]),
    ...("index" in outcome && outcome.index > 0 ? ["a later edit fails"] : [])
  ]
}

const editStateNames = [
  "an opener that opens no block",
  "a synced block",
  "malformed markup",
  "all edits applied",
  "NoMatch",
  "MultipleMatches",
  "BlockNotFound",
  "BlockAmbiguous",
  "BlockSynced",
  "BlockMarkup",
  "a later edit fails",
  "a comment closed before a block",
  "nested",
  "invalid_type",
  "malformed_open"
]

const BLOCK_A = ['<block type="a">', "", "- [ ] item", "", "</block>"] as const

const editMeasured = ["unclosed", "stray_close"]

const editConstructed: ReadonlyArray<ConstructedHistory<History>> = [
  {
    name: "replace one checkbox",
    enters: ["all edits applied"],
    build: (base) => ({
      ...base,
      lines: ["text", ...BLOCK_A],
      edits: [
        {
          kind: "replace",
          oldText: "- [ ] item",
          newText: "changed",
          replaceAll: null
        }
      ]
    })
  },
  {
    name: "text that matches nothing",
    enters: ["NoMatch"],
    build: (base) => ({
      ...base,
      lines: ["text"],
      edits: [
        { kind: "replace", oldText: "missing", newText: "", replaceAll: null }
      ]
    })
  },
  {
    name: "two matches without replaceAll",
    enters: ["MultipleMatches"],
    build: (base) => ({
      ...base,
      lines: ["text", "text"],
      edits: [
        { kind: "replace", oldText: "text", newText: "", replaceAll: false }
      ]
    })
  },
  {
    name: "a block opener inside a fence",
    enters: ["an opener that opens no block", "BlockNotFound"],
    build: (base) => ({
      ...base,
      lines: ["```", ...BLOCK_A, "```"],
      edits: [{ kind: "replace_block", type: "a", content: "new" }]
    })
  },
  {
    name: "two blocks of one type",
    enters: ["BlockAmbiguous"],
    build: (base) => ({
      ...base,
      lines: [...BLOCK_A, ...BLOCK_A],
      edits: [{ kind: "replace_block", type: "a", content: "new" }]
    })
  },
  {
    name: "a synced block",
    enters: ["a synced block", "BlockSynced"],
    build: (base) => ({
      ...base,
      lines: ['<block type="a" sync>', "- [ ] item", "</block>"],
      edits: [{ kind: "replace_block", type: "a", content: "new" }]
    })
  },
  {
    name: "an append that leaves a block open",
    enters: ["BlockMarkup", "a later edit fails"],
    build: (base) => ({
      ...base,
      lines: ["text"],
      edits: [
        { kind: "append", text: "more" },
        { kind: "append", text: '<block type="c">' }
      ]
    })
  },
  {
    name: "a block after a closed comment",
    enters: ["a comment closed before a block", "all edits applied"],
    build: (base) => ({
      ...base,
      lines: ["<!--", "text", "-->", ...BLOCK_A],
      edits: [{ kind: "replace_block", type: "a", content: "new" }]
    })
  },
  {
    name: "an edit that nests a block in a closed one",
    enters: ["nested", "BlockMarkup"],
    build: (base) => ({
      ...base,
      lines: [...BLOCK_A],
      edits: [
        {
          kind: "replace",
          oldText: "- [ ] item",
          newText: '<block type="b">\n\nB\n\n</block>',
          replaceAll: null
        }
      ]
    })
  },
  {
    name: "an edit that writes an opener with a bad type",
    enters: ["invalid_type", "BlockMarkup"],
    build: (base) => ({
      ...base,
      lines: ["text"],
      edits: [
        {
          kind: "replace",
          oldText: "text",
          newText: '<block type="Bad">',
          replaceAll: null
        }
      ]
    })
  },
  {
    name: "an edit that writes an opener with extra attributes",
    enters: ["malformed_open", "BlockMarkup"],
    build: (base) => ({
      ...base,
      lines: ["text"],
      edits: [
        {
          kind: "replace",
          oldText: "text",
          newText: '<block type="a" foo>',
          replaceAll: null
        }
      ]
    })
  },
  {
    name: "malformed markup before the edits",
    enters: ["malformed markup"],
    build: (base) => ({
      ...base,
      lines: ['<block type="Bad">', "text"],
      edits: [{ kind: "append", text: '<block type="c">' }]
    })
  }
]

const outcomeOf = async (body: string, edits: ReadonlyArray<EditHistory>) => {
  const { applyTicketBodyEdits } = await bodyEdits()
  const result = applyTicketBodyEdits(body, edits.map(toEdit))
  if (Result.isSuccess(result)) return { ok: result.success }
  const { index, failure } = result.failure
  return {
    index,
    failure: failure._tag,
    ...("count" in failure ? { count: failure.count } : {}),
    ...("issue" in failure
      ? {
          issue: {
            line: failure.issue.line,
            code: failure.issue.code,
            source: failure.issue.source
          }
        }
      : {})
  }
}

const threw = (
  observations: ReadonlyArray<{ checkpoint: string; value: unknown }>,
  law: string
) => {
  const error = observations.find((o) => o.checkpoint === "error")
  return error === undefined
    ? undefined
    : violation("error", `production threw ${String(error.value)}`, law)
}

oracleProperty({
  id: "ticket-body-edits",
  law: {
    statement:
      "For every description and every one to four edits, applyTicketBodyEdits applies them in order: replace swaps exact text that matches once (or every match with replaceAll), append adds the trimmed text after a blank line, replace_block replaces the one non-synced block of that type outside code; the first failure names its index and kind and nothing is applied, and an edit that breaks well-formed markup fails with its first issue.",
    authority:
      "packages/shared/src/tools/Tools.ts update_ticket `edits` description; packages/shared/src/tickets/bodyEdits.test.ts. Adopted by Luuk Munneke (GitHub Atchferox), 2026-12-04.",
    limits:
      "Descriptions are built from a fixed set of lines; openers with other attributes are not generated. Text edits inside a synced block are stored as written."
  },
  owns: ["packages/shared/src/tickets/bodyEdits.ts#applyTicketBodyEdits"],
  histories: {
    arbitrary,
    states: editStateNames,
    measured: editMeasured,
    runs: 200,
    fixedSeeds: [1],
    constructed: editConstructed
  },
  reached: (history) => editStates(history),
  model: (history) => expectedOutcome(history),
  driver: async (history, observe) => {
    try {
      observe("outcome", await outcomeOf(bodyOf(history), history.edits))
    } catch (error) {
      observe("error", String(error))
    }
  },
  check: (_history, observations, expected) =>
    threw(observations, "B1-B4 edits") ??
    differs(
      "outcome",
      "B1-B4 edits",
      observations.find((o) => o.checkpoint === "outcome")?.value,
      expected
    ) ??
    pass,
  calibrations: [
    {
      name: "a replace that also touches the rest of the body",
      law: "B1-B4 edits",
      history: { constructed: "replace one checkbox" },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === "outcome" ? { ...o, value: { ok: "changed" } } : o
        )
    }
  ]
})

const segmentsOf = (
  segments: ReadonlyArray<
    | Readonly<{ _tag: "markdown"; text: string }>
    | Readonly<{ _tag: "block"; type: string; content: string; sync?: boolean }>
  >
) =>
  segments.map((segment) =>
    segment._tag === "markdown"
      ? { markdown: segment.text }
      : {
          block: segment.type,
          content: segment.content,
          sync: segment.sync === true
        }
  )

oracleProperty({
  id: "ticket-blocks-round-trip",
  law: {
    statement:
      "For every description, parseTicketBlocks gives the markdown between blocks and each block's content with blank lines trimmed, and serializing those segments and parsing again gives the same segments.",
    authority:
      "Decision by Luuk Munneke (GitHub Atchferox), 2026-12-04: the block parser and serializer round-trip.",
    limits:
      "Descriptions are built from a fixed set of lines; openers with other attributes are not generated."
  },
  owns: [
    "packages/shared/src/tickets/blocks.ts#parseTicketBlocks",
    "packages/shared/src/tickets/blocks.ts#serializeTicketBlocks"
  ],
  histories: {
    arbitrary,
    states: ["an opener that opens no block", "a synced block"],
    runs: 200,
    fixedSeeds: [1],
    constructed: editConstructed
      .filter(
        (construction) =>
          construction.name === "a block opener inside a fence" ||
          construction.name === "a synced block"
      )
      .map((construction) => ({
        ...construction,
        enters: construction.enters.filter(
          (state) =>
            state === "an opener that opens no block" ||
            state === "a synced block"
        )
      }))
  },
  reached: (history) =>
    lineStates(history).filter((state) => state !== "malformed markup"),
  model: (history) => expectedSegments(history),
  driver: async (history, observe) => {
    try {
      const { parseTicketBlocks, serializeTicketBlocks } = await blocks()
      const parsed = parseTicketBlocks(bodyOf(history))
      observe("parsed", segmentsOf(parsed))
      observe(
        "reparsed",
        segmentsOf(parseTicketBlocks(serializeTicketBlocks(parsed)))
      )
    } catch (error) {
      observe("error", String(error))
    }
  },
  check: (_history, observations, expected) =>
    threw(observations, "B5 round trip") ??
    differs(
      "parsed",
      "B5 round trip",
      observations.find((o) => o.checkpoint === "parsed")?.value,
      expected
    ) ??
    differs(
      "reparsed",
      "B5 round trip",
      observations.find((o) => o.checkpoint === "reparsed")?.value,
      expected
    ) ??
    pass,
  calibrations: [
    {
      name: "a serializer that drops a block",
      law: "B5 round trip",
      history: { constructed: "a synced block" },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === "reparsed" ? { ...o, value: [] } : o
        )
    }
  ]
})
