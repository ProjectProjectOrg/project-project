import { parseTicketBlocks, stripHints, TicketBlockSegment } from "@pp/shared"

import {
  collectReferenceDefinitions,
  expandReferences
} from "./markdownReferences"

export type DiffUnit = Readonly<{ line: number; markdown: string }> &
  (
    | Readonly<{ kind: "heading"; level: number; text: string }>
    | Readonly<{ kind: "task"; depth: number; checked: boolean; text: string }>
    | Readonly<{ kind: "bullet"; depth: number; text: string }>
    | Readonly<{
        kind: "ordered"
        depth: number
        ordinal: number
        text: string
      }>
    | Readonly<{ kind: "quote"; text: string }>
    | Readonly<{ kind: "paragraph"; text: string }>
    | Readonly<{ kind: "code" | "table" | "rule" | "media" }>
  )

export type TextUnit = Extract<DiffUnit, { text: string }>
export type ListUnit = Extract<DiffUnit, { depth: number }>
export type OpaqueUnit = Exclude<DiffUnit, TextUnit>

const FENCE = /^ {0,3}(`{3,}|~{3,})/u
const HEADING = /^ {0,3}(#{1,6})(?:\s+(.*?))?\s*#*\s*$/u
const SETEXT = /^ {0,3}(=+|-+)\s*$/u
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/u
const LIST_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])(?:\s+(.*))?$/u
const TASK_BOX = /^\[([ xX])\](?:\s+(.*))?$/u
const QUOTE = /^ {0,3}>\s?(.*)$/u
const TABLE_DELIMITER =
  /^ {0,3}\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?\s*$/u
const REFERENCE_DEFINITION = /^ {0,3}\[[^\]]+\]:[ \t]*\S/u
const INDENTED_CODE = /^(?: {4}|\t)/u
const HAS_IMAGE = /!\[[^\]]*\]\([^)]+\)/u

export const isList = (unit: DiffUnit | undefined): unit is ListUnit =>
  unit !== undefined &&
  (unit.kind === "task" || unit.kind === "bullet" || unit.kind === "ordered")

export const isText = (unit: DiffUnit): unit is TextUnit => "text" in unit

const isTableStart = (line: string, next: string | undefined) =>
  next !== undefined &&
  line.includes("|") &&
  next.includes("|") &&
  TABLE_DELIMITER.test(next)

const depthOf = (indent: string) =>
  Math.floor(indent.replace(/\t/gu, "  ").length / 2)

const startsUnit = (line: string) =>
  FENCE.test(line) ||
  HEADING.test(line) ||
  RULE.test(line) ||
  LIST_ITEM.test(line) ||
  QUOTE.test(line)

const breakMarker = (line: string) => {
  if (/ {2,}$/u.test(line)) return { content: line.trim(), hard: true }
  const trimmed = line.trim()
  let slashes = 0
  for (let i = trimmed.length - 1; i >= 0 && trimmed[i] === "\\"; i -= 1)
    slashes += 1
  return slashes % 2 === 1
    ? { content: trimmed.slice(0, -1).trimEnd(), hard: true }
    : { content: trimmed, hard: false }
}

export const visualText = (lines: ReadonlyArray<string>) => {
  const visual = [""]
  for (const line of lines) {
    const { content, hard } = breakMarker(line)
    const last = visual.length - 1
    const current = visual[last] ?? ""
    visual[last] =
      current === ""
        ? content
        : content === ""
          ? current
          : `${current} ${content}`
    if (hard) visual.push("")
  }
  let start = 0
  let end = visual.length
  while (start < end && visual[start] === "") start += 1
  while (end > start && visual[end - 1] === "") end -= 1
  return visual.slice(start, end).join("\n")
}

const hardBroken = (text: string, indent: string) =>
  text.split("\n").join(`\\\n${indent}`)

type Head =
  | Readonly<{ kind: "paragraph" | "quote" }>
  | Readonly<{ kind: "task"; depth: number; checked: boolean; prefix: string }>
  | Readonly<{ kind: "bullet"; depth: number; prefix: string }>
  | Readonly<{
      kind: "ordered"
      depth: number
      indent: string
      delimiter: string
      start: number
    }>

type Draft =
  | Readonly<{ kind: "text"; head: Head; line: number; content: Array<string> }>
  | Readonly<{
      kind: "code" | "table"
      line: number
      source: Array<string>
      fence: string | null
    }>

const listHead = (line: string) => {
  const item = LIST_ITEM.exec(line)
  if (item === null) return null
  const [, indent = "", marker = "", rest = ""] = item
  const depth = depthOf(indent)
  if (/\d/u.test(marker))
    return {
      head: {
        kind: "ordered",
        depth,
        indent,
        delimiter: marker.slice(-1),
        start: Number.parseInt(marker, 10)
      },
      content: rest
    } as const
  const task = TASK_BOX.exec(rest)
  if (task !== null)
    return {
      head: {
        kind: "task",
        depth,
        checked: task[1] !== " ",
        prefix: `${indent}${marker} [${task[1] === " " ? " " : "x"}] `
      },
      content: task[2] ?? ""
    } as const
  return {
    head: { kind: "bullet", depth, prefix: `${indent}${marker} ` },
    content: rest
  } as const
}

const finish = (
  draft: Draft,
  ordinalFor: (depth: number, start: number) => number,
  refs: ReadonlyMap<string, string>
) => {
  if (draft.kind !== "text") {
    const lines = draft.source
    let end = lines.length
    if (draft.kind === "code" && draft.fence === null)
      while (end > 0 && (lines[end - 1]?.trim() ?? "") === "") end -= 1
    return {
      kind: draft.kind,
      line: draft.line,
      markdown: lines.slice(0, end).join("\n")
    } satisfies DiffUnit
  }
  const text = expandReferences(visualText(draft.content), refs)
  const { head, line } = draft
  switch (head.kind) {
    case "paragraph":
      if (text === "") return null
      return HAS_IMAGE.test(text)
        ? ({
            kind: "media",
            line,
            markdown: hardBroken(text, "")
          } satisfies DiffUnit)
        : ({
            kind: "paragraph",
            line,
            text,
            markdown: hardBroken(text, "")
          } satisfies DiffUnit)
    case "quote":
      return {
        kind: "quote",
        line,
        text,
        markdown: `> ${hardBroken(text, "> ")}`
      } satisfies DiffUnit
    case "task":
    case "bullet": {
      const indent = " ".repeat(head.prefix.length)
      const markdown = `${head.prefix}${hardBroken(text, indent)}`
      return head.kind === "task"
        ? ({
            kind: "task",
            line,
            depth: head.depth,
            checked: head.checked,
            text,
            markdown
          } satisfies DiffUnit)
        : ({
            kind: "bullet",
            line,
            depth: head.depth,
            text,
            markdown
          } satisfies DiffUnit)
    }
    default: {
      const ordinal = ordinalFor(head.depth, head.start)
      const prefix = `${head.indent}${ordinal}${head.delimiter} `
      return {
        kind: "ordered",
        line,
        depth: head.depth,
        ordinal,
        text,
        markdown: `${prefix}${hardBroken(text, " ".repeat(prefix.length))}`
      } satisfies DiffUnit
    }
  }
}

export function parseUnits(
  markdown: string,
  refs: ReadonlyMap<string, string> = collectReferenceDefinitions(markdown)
) {
  const lines = markdown.replace(/\r\n?/gu, "\n").split("\n")
  const units: Array<DiffUnit> = []
  const counters: Array<number> = []
  const push = (unit: DiffUnit) => {
    if (isList(unit)) {
      counters.length = unit.depth + 1
      counters[unit.depth] = unit.kind === "ordered" ? unit.ordinal : 0
    } else counters.length = 0
    units.push(unit)
  }
  const ordinalFor = (depth: number, start: number) => {
    const previous = counters[depth] ?? 0
    return previous > 0 ? previous + 1 : start
  }
  let open: Draft | null = null
  const close = () => {
    if (open === null) return
    const unit = finish(open, ordinalFor, refs)
    if (unit !== null) push(unit)
    open = null
  }
  for (const [at, line] of lines.entries()) {
    const current: Draft | null = open
    if (current?.kind === "code") {
      if (current.fence !== null) {
        current.source.push(line)
        const closing = FENCE.exec(line)?.[1]
        if (
          closing !== undefined &&
          closing[0] === current.fence[0] &&
          closing.length >= current.fence.length &&
          line.trim() === closing
        )
          close()
        continue
      }
      if (line.trim() === "" || INDENTED_CODE.test(line)) {
        current.source.push(line)
        continue
      }
      close()
    }
    if (line.trim() === "") {
      close()
      continue
    }
    if (current?.kind === "table" && line.includes("|")) {
      current.source.push(line)
      continue
    }
    if (current?.kind === "text") {
      const { head } = current
      const quoted = head.kind === "quote" ? QUOTE.exec(line) : null
      if (quoted !== null) {
        current.content.push(quoted[1] ?? "")
        continue
      }
      const setext = head.kind === "paragraph" ? SETEXT.exec(line) : null
      if (setext !== null) {
        const text = expandReferences(
          visualText(current.content).replace(/\n+/gu, " "),
          refs
        )
        const level = setext[1]?.startsWith("=") ? 1 : 2
        push({
          kind: "heading",
          line: current.line,
          level,
          text,
          markdown: `${"#".repeat(level)} ${text}`
        })
        open = null
        continue
      }
      const lazy =
        (head.kind === "paragraph" &&
          !startsUnit(line) &&
          !isTableStart(line, lines[at + 1])) ||
        (head.kind !== "paragraph" &&
          head.kind !== "quote" &&
          /^\s+\S/u.test(line) &&
          !startsUnit(line))
      if (lazy) {
        current.content.push(line)
        continue
      }
    }
    close()
    const fence = FENCE.exec(line)?.[1]
    if (fence !== undefined) {
      open = { kind: "code", line: at, source: [line], fence }
      continue
    }
    if (INDENTED_CODE.test(line)) {
      open = { kind: "code", line: at, source: [line], fence: null }
      continue
    }
    if (isTableStart(line, lines[at + 1])) {
      open = { kind: "table", line: at, source: [line], fence: null }
      continue
    }
    if (REFERENCE_DEFINITION.test(line)) continue
    const heading = HEADING.exec(line)
    if (heading !== null) {
      const text = expandReferences(heading[2] ?? "", refs)
      const level = heading[1]?.length ?? 1
      push({
        kind: "heading",
        line: at,
        level,
        text,
        markdown: `${"#".repeat(level)} ${text}`
      })
      continue
    }
    if (RULE.test(line)) {
      push({ kind: "rule", line: at, markdown: "---" })
      continue
    }
    const list = listHead(line)
    if (list !== null) {
      open = {
        kind: "text",
        head: list.head,
        line: at,
        content: [list.content]
      }
      continue
    }
    const quote = QUOTE.exec(line)
    open =
      quote === null
        ? {
            kind: "text",
            head: { kind: "paragraph" },
            line: at,
            content: [line]
          }
        : {
            kind: "text",
            head: { kind: "quote" },
            line: at,
            content: [quote[1] ?? ""]
          }
  }
  close()
  return units satisfies ReadonlyArray<DiffUnit>
}

export type DocumentSection = Readonly<{
  blockType: string | null
  units: ReadonlyArray<DiffUnit>
}>

export const documentSections = (markdown: string) => {
  const refs = collectReferenceDefinitions(markdown)
  return parseTicketBlocks(markdown).map((segment) =>
    TicketBlockSegment.$is("block")(segment)
      ? {
          blockType: segment.type,
          units: parseUnits(stripHints(segment.content), refs)
        }
      : { blockType: null, units: parseUnits(segment.text, refs) }
  ) satisfies ReadonlyArray<DocumentSection>
}
