import { parseTicketBlocks, TicketBlockSegment } from "@pp/shared"

import {
  align,
  diffInline,
  groupInlineLines,
  parseInlineTokens,
  type InlineLineGroup,
  type InlineMarks,
  type InlinePart,
  type InlineSpan
} from "./inlineMarkdownDiff"

export {
  diffInline,
  groupInlineLines,
  type InlineLineGroup,
  type InlineMarks,
  type InlinePart,
  type InlineSpan
}

export type DiffUnit = Readonly<{ source: string; line: number }> &
  (
    | Readonly<{ kind: "heading"; level: number; text: string }>
    | Readonly<{ kind: "task"; depth: number; checked: boolean; text: string }>
    | Readonly<{ kind: "bullet"; depth: number; text: string }>
    | Readonly<{ kind: "ordered"; depth: number; marker: string; text: string }>
    | Readonly<{ kind: "quote"; text: string }>
    | Readonly<{ kind: "code" }>
    | Readonly<{ kind: "table" }>
    | Readonly<{ kind: "paragraph"; text: string }>
  )

type ListUnit = Extract<DiffUnit, { depth: number }>

const FENCE = /^ {0,3}(`{3,}|~{3,})/u
const HEADING = /^ {0,3}(#{1,6})(?:\s+(.*?))?\s*#*\s*$/u
const TASK = /^(\s*)[-*+]\s+\[([ xX])\](?:\s+(.*))?$/u
const BULLET = /^(\s*)[-*+](?:\s+(.*))?$/u
const ORDERED = /^(\s*)(\d{1,9}[.)])(?:\s+(.*))?$/u
const QUOTE = /^ {0,3}>\s?(.*)$/u
const TABLE_DELIMITER =
  /^ {0,3}\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?\s*$/u
const HAS_IMAGE = /!\[[^\]]*\]\([^)]+\)/u

const isTableStart = (line: string, nextLine: string | undefined) =>
  nextLine !== undefined &&
  line.includes("|") &&
  nextLine.includes("|") &&
  TABLE_DELIMITER.test(nextLine)

const depthOf = (indent: string) =>
  Math.floor(indent.replace(/\t/gu, "  ").length / 2)

const isList = (unit: DiffUnit | undefined): unit is ListUnit =>
  unit !== undefined &&
  (unit.kind === "task" || unit.kind === "bullet" || unit.kind === "ordered")

const startsUnit = (line: string) =>
  FENCE.test(line) ||
  HEADING.test(line) ||
  BULLET.test(line) ||
  ORDERED.test(line) ||
  QUOTE.test(line)

const hasTrailingSpaces = (line: string) => / {2,}$/u.test(line)

const hasTrailingBackslash = (line: string) => {
  let slashes = 0
  for (let i = line.length - 1; i >= 0 && line[i] === "\\"; i -= 1) slashes += 1
  return slashes % 2 === 1
}

const lastSourceLine = (source: string) => {
  const nl = source.lastIndexOf("\n")
  return nl === -1 ? source : source.slice(nl + 1)
}

const continued = (unit: DiffUnit, line: string, text = line) => {
  const source = `${unit.source}\n${line}`
  switch (unit.kind) {
    case "code":
    case "table":
    case "heading":
      return { ...unit, source } satisfies DiffUnit
    default: {
      const prev = lastSourceLine(unit.source)
      const trailingSpaces = hasTrailingSpaces(prev)
      const trailingBackslash = !trailingSpaces && hasTrailingBackslash(prev)
      const clean = text.trim()
      if (trailingSpaces || trailingBackslash) {
        const prefix = trailingBackslash
          ? unit.text.slice(0, -1).replace(/[ \t]+$/u, "")
          : unit.text
        return {
          ...unit,
          source,
          text: `${prefix}\n${clean}`
        } satisfies DiffUnit
      }
      return {
        ...unit,
        source,
        text: clean === "" ? unit.text : `${unit.text} ${clean}`.trim()
      } satisfies DiffUnit
    }
  }
}

const lineUnit = (line: string, at: number) => {
  const heading = HEADING.exec(line)
  if (heading !== null)
    return {
      kind: "heading",
      source: line,
      line: at,
      level: heading[1]?.length ?? 1,
      text: heading[2] ?? ""
    } satisfies DiffUnit
  const task = TASK.exec(line)
  if (task !== null)
    return {
      kind: "task",
      source: line,
      line: at,
      depth: depthOf(task[1] ?? ""),
      checked: task[2] !== " ",
      text: (task[3] ?? "").trim()
    } satisfies DiffUnit
  const bullet = BULLET.exec(line)
  if (bullet !== null)
    return {
      kind: "bullet",
      source: line,
      line: at,
      depth: depthOf(bullet[1] ?? ""),
      text: (bullet[2] ?? "").trim()
    } satisfies DiffUnit
  const ordered = ORDERED.exec(line)
  if (ordered !== null)
    return {
      kind: "ordered",
      source: line,
      line: at,
      depth: depthOf(ordered[1] ?? ""),
      marker: ordered[2] ?? "",
      text: (ordered[3] ?? "").trim()
    } satisfies DiffUnit
  const quote = QUOTE.exec(line)
  if (quote !== null)
    return {
      kind: "quote",
      source: line,
      line: at,
      text: (quote[1] ?? "").trim()
    } satisfies DiffUnit
  return {
    kind: "paragraph",
    source: line,
    line: at,
    text: line.trim()
  } satisfies DiffUnit
}

export function parseUnits(markdown: string) {
  const lines = markdown.replace(/\r\n?/gu, "\n").split("\n")
  const units: Array<DiffUnit> = []
  let open: DiffUnit | null = null
  let fence: string | null = null
  const close = () => {
    if (open !== null) units.push(open)
    open = null
  }
  for (const [at, line] of lines.entries()) {
    if (fence !== null && open !== null) {
      open = continued(open, line)
      const closing = FENCE.exec(line)?.[1]
      if (
        closing !== undefined &&
        closing[0] === fence[0] &&
        closing.length >= fence.length &&
        line.trim() === closing
      ) {
        fence = null
        close()
      }
      continue
    }
    if (line.trim() === "") {
      close()
      continue
    }
    const opening = FENCE.exec(line)?.[1]
    if (opening !== undefined) {
      close()
      fence = opening
      open = { kind: "code", source: line, line: at }
      continue
    }
    const current: DiffUnit | null = open
    if (current !== null) {
      if (current.kind === "table" && line.includes("|")) {
        open = continued(current, line)
        continue
      }
      const lazy =
        (current.kind === "paragraph" &&
          !startsUnit(line) &&
          !isTableStart(line, lines[at + 1])) ||
        (isList(current) && /^\s+\S/u.test(line) && !startsUnit(line))
      const quoted = current.kind === "quote" ? QUOTE.exec(line) : null
      if (quoted !== null) {
        open = continued(current, line, quoted[1] ?? "")
        continue
      }
      if (lazy) {
        open = continued(current, line)
        continue
      }
    }
    close()
    if (isTableStart(line, lines[at + 1])) {
      open = { kind: "table", source: line, line: at }
      continue
    }
    const unit = lineUnit(line, at)
    if (unit.kind === "heading") units.push(unit)
    else open = unit
  }
  close()
  return units satisfies ReadonlyArray<DiffUnit>
}

const textOf = (unit: DiffUnit) =>
  unit.kind === "code" || unit.kind === "table" ? unit.source : unit.text

const comparable = (a: DiffUnit, b: DiffUnit) =>
  a.kind !== "code" &&
  b.kind !== "code" &&
  a.kind !== "table" &&
  b.kind !== "table" &&
  !HAS_IMAGE.test(textOf(a)) &&
  !HAS_IMAGE.test(textOf(b)) &&
  (a.kind === b.kind || (isList(a) && isList(b)))

const visibleWords = (text: string) =>
  parseInlineTokens(text)
    .flatMap((span) =>
      span.kind === "break"
        ? []
        : [span.kind === "mention" ? span.label : span.text]
    )
    .filter((word) => word.trim() !== "")

const similarity = (a: string, b: string) => {
  const from = visibleWords(a)
  const to = visibleWords(b)
  if (from.length === 0 && to.length === 0) return 1
  const shared = align(from, to, (x, y) => x === y).filter(
    (step) => step.kind === "same"
  ).length
  return (2 * shared) / (from.length + to.length)
}

const SIMILAR = 0.4

export type UnitChange =
  | Readonly<{ change: "added"; unit: DiffUnit }>
  | Readonly<{ change: "removed"; unit: DiffUnit }>
  | Readonly<{
      change: "modified"
      from: DiffUnit
      unit: DiffUnit
      parts: ReadonlyArray<InlinePart>
    }>

const pairChanges = (
  removed: ReadonlyArray<DiffUnit>,
  added: ReadonlyArray<DiffUnit>
) => {
  const changes: Array<UnitChange> = []
  let next = 0
  for (const from of removed) {
    let match = -1
    for (let j = next; j < added.length; j += 1) {
      const to = added[j]
      if (
        to !== undefined &&
        comparable(from, to) &&
        similarity(textOf(from), textOf(to)) >= SIMILAR
      ) {
        match = j
        break
      }
    }
    if (match === -1) {
      changes.push({ change: "removed", unit: from })
      continue
    }
    for (const unit of added.slice(next, match))
      changes.push({ change: "added", unit })
    const to = added[match]
    if (to !== undefined)
      changes.push({
        change: "modified",
        from,
        unit: to,
        parts: diffInline(textOf(from), textOf(to))
      })
    next = match + 1
  }
  for (const unit of added.slice(next)) changes.push({ change: "added", unit })
  return changes
}

export type DiffRun =
  | Readonly<{ kind: "same"; units: ReadonlyArray<DiffUnit> }>
  | Readonly<{
      kind: "hunk"
      index: number
      tone: "changed" | "removed"
      changes: ReadonlyArray<UnitChange>
    }>

const diffUnits = (
  from: ReadonlyArray<DiffUnit>,
  to: ReadonlyArray<DiffUnit>,
  firstHunk: number
) => {
  const runs: Array<DiffRun> = []
  let removed: Array<DiffUnit> = []
  let added: Array<DiffUnit> = []
  let hunks = firstHunk
  const flush = () => {
    if (removed.length === 0 && added.length === 0) return
    const changes = pairChanges(removed, added)
    runs.push({
      kind: "hunk",
      index: hunks,
      tone: changes.every((c) => c.change === "removed")
        ? "removed"
        : "changed",
      changes
    })
    hunks += 1
    removed = []
    added = []
  }
  for (const step of align(from, to, (a, b) => a.source === b.source)) {
    if (step.kind === "removed") removed.push(step.from)
    else if (step.kind === "added") added.push(step.to)
    else {
      flush()
      const last = runs.at(-1)
      if (last?.kind === "same")
        runs[runs.length - 1] = {
          kind: "same",
          units: [...last.units, step.to]
        }
      else runs.push({ kind: "same", units: [step.to] })
    }
  }
  flush()
  return { runs, hunks }
}

type Section = Readonly<{ blockType: string | null; text: string }>

const sectionsOf = (markdown: string) =>
  parseTicketBlocks(markdown).map((segment) =>
    TicketBlockSegment.$is("block")(segment)
      ? { blockType: segment.type, text: segment.content }
      : { blockType: null, text: segment.text }
  ) satisfies ReadonlyArray<Section>

export type DiffSection = Readonly<{
  key: string
  blockType: string | null
  change: "same" | "added" | "removed" | "modified"
  runs: ReadonlyArray<DiffRun>
}>

export type DescriptionDiff = Readonly<{
  sections: ReadonlyArray<DiffSection>
  hunkCount: number
}>

export function diffDescription(from: string, to: string) {
  const sections: Array<DiffSection> = []
  let hunkCount = 0
  const push = (
    blockType: string | null,
    before: string,
    after: string,
    change: DiffSection["change"]
  ) => {
    const { runs, hunks } = diffUnits(
      parseUnits(before),
      parseUnits(after),
      hunkCount
    )
    hunkCount = hunks
    sections.push({
      key: `${blockType ?? "markdown"}-${sections.length}`,
      blockType,
      change:
        change === "same" && runs.some((run) => run.kind === "hunk")
          ? "modified"
          : change,
      runs
    })
  }
  for (const step of align(
    sectionsOf(from),
    sectionsOf(to),
    (a, b) => a.blockType === b.blockType
  )) {
    if (step.kind === "same")
      push(step.to.blockType, step.from.text, step.to.text, "same")
    else if (step.kind === "removed")
      push(step.from.blockType, step.from.text, "", "removed")
    else push(step.to.blockType, "", step.to.text, "added")
  }
  return { sections, hunkCount } satisfies DescriptionDiff
}

export const sameRunMarkdown = (units: ReadonlyArray<DiffUnit>) =>
  units.reduce(
    (markdown, unit, index) =>
      index === 0
        ? unit.source
        : `${markdown}${isList(unit) && isList(units[index - 1]) ? "\n" : "\n\n"}${unit.source}`,
    ""
  )
