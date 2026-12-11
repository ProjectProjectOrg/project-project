import {
  piecesBetween,
  type DiffChange,
  type DiffLine,
  type LineChange,
  type Piece
} from "./descriptionPieces"
import {
  isList,
  isText,
  type DiffUnit,
  type ListUnit,
  type OpaqueUnit,
  type TextUnit
} from "./descriptionUnits"
import { diffInline, type InlinePart } from "./inlineMarkdownDiff"

export type DiffTone = "changed" | "removed"
export type Hunk = Readonly<{ index: number; tone: DiffTone }>

export type LineGroup = Readonly<{
  hunk: Hunk | null
  lines: ReadonlyArray<DiffLine>
}>

export type ListItem = Readonly<{
  unit: ListUnit
  change: LineChange
  parts: ReadonlyArray<InlinePart>
  checkChanged: boolean
  hunk: Hunk | null
}>

export type DiffElement =
  | Readonly<{ kind: "same"; key: string; markdown: string }>
  | Readonly<{
      kind: "unit"
      key: string
      change: DiffChange
      unit: Exclude<TextUnit, ListUnit>
      parts: ReadonlyArray<InlinePart>
      hunk: Hunk
    }>
  | Readonly<{
      kind: "opaque"
      key: string
      change: "added" | "removed"
      unit: OpaqueUnit
      hunk: Hunk
    }>
  | Readonly<{ kind: "lines"; key: string; groups: ReadonlyArray<LineGroup> }>
  | Readonly<{
      kind: "list"
      key: string
      ordered: boolean
      items: ReadonlyArray<ListItem>
    }>

export type DiffSection = Readonly<{
  key: string
  blockType: string | null
  change: "same" | DiffChange
  elements: ReadonlyArray<DiffElement>
}>

export type DescriptionDiff = Readonly<{
  sections: ReadonlyArray<DiffSection>
  hunkCount: number
}>

const toneOf = (changes: ReadonlyArray<LineChange>) =>
  changes.every((change) => change === "removed" || change === "same")
    ? "removed"
    : "changed"

const sectionChange = (pieces: ReadonlyArray<Piece>) => {
  const changes = pieces.map((piece) =>
    piece.kind === "change" ? piece.change : piece.kind
  )
  if (changes.every((change) => change === "same")) return "same"
  if (changes.every((change) => change === "added")) return "added"
  if (changes.every((change) => change === "removed")) return "removed"
  return "modified"
}

const containerOf = (unit: DiffUnit) =>
  isList(unit) ? (unit.kind === "ordered" ? "ol" : "ul") : null

const joined = (
  units: ReadonlyArray<Readonly<{ unit: DiffUnit; markdown: string }>>
) =>
  units.reduce((markdown, { unit, markdown: next }, index) => {
    if (index === 0) return next
    const previous = units[index - 1]?.unit
    const container = containerOf(unit)
    const separator =
      container !== null &&
      previous !== undefined &&
      containerOf(previous) === container
        ? "\n"
        : "\n\n"
    return `${markdown}${separator}${next}`
  }, "")

function buildSection(pieces: ReadonlyArray<Piece>, nextHunk: () => number) {
  const elements: Array<DiffElement> = []
  let same: Array<Readonly<{ unit: DiffUnit; markdown: string }>> = []
  let run: number | null = null
  const flushSame = () => {
    if (same.length === 0) return
    elements.push({
      kind: "same",
      key: `same-${same[0]?.unit.line ?? elements.length}`,
      markdown: joined(same)
    })
    same = []
  }
  const closeRun = () => {
    if (run === null) return
    const hunk = run
    run = null
    const inRun = (element: DiffElement) =>
      (element.kind === "unit" || element.kind === "opaque") &&
      element.hunk.index === hunk
    const tone = toneOf(
      elements.flatMap((element) =>
        (element.kind === "unit" || element.kind === "opaque") && inRun(element)
          ? [element.change]
          : []
      )
    )
    for (const [index, element] of elements.entries())
      if (
        (element.kind === "unit" || element.kind === "opaque") &&
        inRun(element)
      )
        elements[index] = { ...element, hunk: { index: hunk, tone } }
  }
  let index = 0
  while (index < pieces.length) {
    const piece = pieces[index]
    if (piece === undefined) break
    const container = containerOf(piece.unit)
    if (container !== null) {
      let end = index + 1
      while (end < pieces.length) {
        const next = pieces[end]
        if (next === undefined || containerOf(next.unit) !== container) break
        end += 1
      }
      const group = pieces.slice(index, end)
      index = end
      closeRun()
      if (group.every((item) => item.kind === "same")) {
        for (const item of group)
          if (item.kind === "same")
            same.push({ unit: item.unit, markdown: item.markdown })
        continue
      }
      flushSame()
      elements.push(listElement(group, container === "ol", nextHunk))
      continue
    }
    index += 1
    if (piece.kind === "same") {
      closeRun()
      same.push({ unit: piece.unit, markdown: piece.markdown })
      continue
    }
    flushSame()
    if (piece.kind === "lines") {
      closeRun()
      elements.push(linesElement(piece, nextHunk))
      continue
    }
    run ??= nextHunk()
    const hunk = { index: run, tone: "changed" } satisfies Hunk
    const key = `${piece.change}-${piece.unit.line}`
    if (isText(piece.unit) && !isList(piece.unit))
      elements.push({
        kind: "unit",
        key,
        change: piece.change,
        unit: piece.unit,
        parts: piece.parts,
        hunk
      })
    else if (!isText(piece.unit) && piece.change !== "modified")
      elements.push({
        kind: "opaque",
        key,
        change: piece.change,
        unit: piece.unit,
        hunk
      })
  }
  flushSame()
  closeRun()
  return elements satisfies ReadonlyArray<DiffElement>
}

function listElement(
  group: ReadonlyArray<Piece>,
  ordered: boolean,
  nextHunk: () => number
) {
  const items: Array<ListItem> = []
  let open: Array<number> = []
  const close = () => {
    const tone = toneOf(open.map((at) => items[at]?.change ?? "same"))
    for (const at of open) {
      const item = items[at]
      if (item !== undefined && item.hunk !== null)
        items[at] = { ...item, hunk: { ...item.hunk, tone } }
    }
    open = []
  }
  let current: Hunk | null = null
  for (const piece of group) {
    if (!isList(piece.unit)) continue
    if (piece.kind !== "change") {
      if (open.length > 0) close()
      current = null
      items.push({
        unit: piece.unit,
        change: "same",
        parts: diffInline(piece.unit.text, piece.unit.text),
        checkChanged: false,
        hunk: null
      })
      continue
    }
    current ??= { index: nextHunk(), tone: "changed" }
    open.push(items.length)
    items.push({
      unit: piece.unit,
      change: piece.change,
      parts: piece.parts,
      checkChanged: piece.checkChanged,
      hunk: current
    })
  }
  if (open.length > 0) close()
  return {
    kind: "list",
    key: `list-${group[0]?.unit.line ?? 0}`,
    ordered,
    items
  } satisfies DiffElement
}

function linesElement(
  piece: Extract<Piece, { kind: "lines" }>,
  nextHunk: () => number
) {
  const groups: Array<{ changed: boolean; lines: Array<DiffLine> }> = []
  for (const line of piece.lines) {
    const changed = line.change !== "same"
    const last = groups.at(-1)
    if (last?.changed === changed) last.lines.push(line)
    else groups.push({ changed, lines: [line] })
  }
  return {
    kind: "lines",
    key: `lines-${piece.unit.line}`,
    groups: groups.map((group) => ({
      hunk: group.changed
        ? {
            index: nextHunk(),
            tone: toneOf(group.lines.map((line) => line.change))
          }
        : null,
      lines: group.lines
    }))
  } satisfies DiffElement
}

export function diffDescription(from: string, to: string) {
  const { pieces, blockTypeOf } = piecesBetween(from, to)
  let hunkCount = 0
  const nextHunk = () => {
    hunkCount += 1
    return hunkCount - 1
  }
  const sections: Array<DiffSection> = []
  let start = 0
  for (let index = 1; index <= pieces.length; index += 1) {
    if (index < pieces.length && pieces[index]?.frame === pieces[start]?.frame)
      continue
    const run = pieces.slice(start, index)
    const frame = run[0]?.frame ?? ""
    sections.push({
      key: `${frame}-${sections.length}`,
      blockType: blockTypeOf(frame),
      change: sectionChange(run),
      elements: buildSection(run, nextHunk)
    })
    start = index
  }
  return { sections, hunkCount } satisfies DescriptionDiff
}
