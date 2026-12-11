import {
  documentSections,
  isList,
  isText,
  type DiffUnit,
  type DocumentSection
} from "./descriptionUnits"
import {
  align,
  diffInline,
  parseInlineTokens,
  type InlinePart
} from "./inlineMarkdownDiff"

export type DiffChange = "added" | "removed" | "modified"
export type LineChange = "same" | DiffChange

export type DiffLine = Readonly<{
  gap: number
  change: LineChange
  parts: ReadonlyArray<InlinePart>
}>

type Atom = Readonly<{
  frame: string
  unit: DiffUnit
  unitIndex: number
  gap: number
  text: string
  key: string
}>

type Step =
  | Readonly<{ kind: "same"; from: Atom; to: Atom }>
  | Readonly<{ kind: "added"; to: Atom }>
  | Readonly<{ kind: "removed"; from: Atom }>
  | Readonly<{
      kind: "modified"
      from: Atom
      to: Atom
      parts: ReadonlyArray<InlinePart>
    }>

export type Piece = Readonly<{ frame: string; unit: DiffUnit }> &
  (
    | Readonly<{ kind: "same"; markdown: string }>
    | Readonly<{
        kind: "change"
        change: DiffChange
        parts: ReadonlyArray<InlinePart>
        checkChanged: boolean
      }>
    | Readonly<{ kind: "lines"; lines: ReadonlyArray<DiffLine> }>
  )

const PROSE = "prose"
const SIMILAR = 0.4

const signature = (unit: DiffUnit) => {
  switch (unit.kind) {
    case "heading":
      return `h${unit.level}`
    case "task":
      return `t${unit.depth}${unit.checked ? "x" : " "}`
    case "bullet":
    case "ordered":
      return `${unit.kind[0]}${unit.depth}`
    default:
      return unit.kind
  }
}

const atomsOf = (
  sections: ReadonlyArray<DocumentSection>,
  frameOf: (section: number) => string
) => {
  const atoms: Array<Atom> = []
  let unitIndex = 0
  for (const [index, section] of sections.entries()) {
    const frame = frameOf(index)
    for (const unit of section.units) {
      const atom = (text: string, gap: number) =>
        ({
          frame,
          unit,
          unitIndex,
          gap,
          text,
          key: `${frame}\u0000${signature(unit)}\u0000${text}`
        }) satisfies Atom
      if (unit.kind === "paragraph") {
        let gap = 0
        for (const line of unit.text.split("\n")) {
          if (line.trim() === "") gap += 1
          else {
            atoms.push(atom(line, gap))
            gap = 0
          }
        }
      } else atoms.push(atom(isText(unit) ? unit.text : unit.markdown, 0))
      unitIndex += 1
    }
  }
  return atoms
}

const blocksOf = (sections: ReadonlyArray<DocumentSection>) =>
  sections.flatMap((section, index) =>
    section.blockType === null ? [] : [{ index, type: section.blockType }]
  )

const pairFrames = (
  from: ReadonlyArray<DocumentSection>,
  to: ReadonlyArray<DocumentSection>
) => {
  const fromIds = new Map<number, string>()
  const toIds = new Map<number, string>()
  for (const step of align(
    blocksOf(from),
    blocksOf(to),
    (a, b) => a.type === b.type
  )) {
    if (step.kind === "removed")
      fromIds.set(step.from.index, `gone-${step.from.index}`)
    else {
      toIds.set(step.to.index, `block-${step.to.index}`)
      if (step.kind === "same")
        fromIds.set(step.from.index, `block-${step.to.index}`)
    }
  }
  return {
    from: (index: number) => fromIds.get(index) ?? PROSE,
    to: (index: number) => toIds.get(index) ?? PROSE
  }
}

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

const comparable = (a: Atom, b: Atom) =>
  a.frame === b.frame &&
  isText(a.unit) &&
  isText(b.unit) &&
  (a.unit.kind === b.unit.kind || (isList(a.unit) && isList(b.unit)))

const MAX_PAIR_COMPARISONS = 2_000

const paired = (removed: ReadonlyArray<Atom>, added: ReadonlyArray<Atom>) => {
  const steps: Array<Step> = []
  let next = 0
  let comparisons = 0
  for (const from of removed) {
    let match = -1
    if (comparisons < MAX_PAIR_COMPARISONS) {
      for (let index = next; index < added.length; index += 1) {
        const to = added[index]
        if (to === undefined || !comparable(from, to)) continue
        comparisons += 1
        if (similarity(from.text, to.text) >= SIMILAR) {
          match = index
          break
        }
        if (comparisons >= MAX_PAIR_COMPARISONS) break
      }
    }
    if (match === -1) {
      steps.push({ kind: "removed", from })
      continue
    }
    for (const to of added.slice(next, match)) steps.push({ kind: "added", to })
    const to = added[match]
    if (to !== undefined)
      steps.push({
        kind: "modified",
        from,
        to,
        parts: diffInline(from.text, to.text)
      })
    next = match + 1
  }
  for (const to of added.slice(next)) steps.push({ kind: "added", to })
  return steps
}

const stepsOf = (from: ReadonlyArray<Atom>, to: ReadonlyArray<Atom>) => {
  const steps: Array<Step> = []
  let removed: Array<Atom> = []
  let added: Array<Atom> = []
  const flush = () => {
    steps.push(...paired(removed, added))
    removed = []
    added = []
  }
  for (const step of align(from, to, (a, b) => a.key === b.key)) {
    if (step.kind === "removed") removed.push(step.from)
    else if (step.kind === "added") added.push(step.to)
    else {
      flush()
      steps.push(step)
    }
  }
  flush()
  return steps
}

const ownerKeys = (steps: ReadonlyArray<Step>) => {
  const mapped = new Map<number, number>()
  for (const step of steps)
    if (
      (step.kind === "same" || step.kind === "modified") &&
      !mapped.has(step.from.unitIndex)
    )
      mapped.set(step.from.unitIndex, step.to.unitIndex)
  const keys = steps.map((step) => {
    if (step.kind !== "removed") return `t${step.to.unitIndex}`
    const owner = mapped.get(step.from.unitIndex)
    return owner === undefined ? `f${step.from.unitIndex}` : `t${owner}`
  })
  for (const [index, step] of steps.entries()) {
    if (step.kind !== "removed" || step.from.unit.kind !== "paragraph") continue
    if (keys[index]?.startsWith("t")) continue
    let before = index - 1
    while (before >= 0 && steps[before]?.kind === "removed") before -= 1
    let after = index + 1
    while (after < steps.length && steps[after]?.kind === "removed") after += 1
    const host = steps[before]
    if (
      host !== undefined &&
      host.kind !== "removed" &&
      host.to.unit.kind === "paragraph" &&
      host.to.frame === step.from.frame &&
      keys[before] === keys[after]
    )
      keys[index] = keys[before] ?? ""
  }
  return keys
}

const asWhole = (parts: ReadonlyArray<InlinePart>) =>
  parts.map((part) =>
    part.span.kind === "break" ? { kind: "same", span: part.span } : part
  ) satisfies ReadonlyArray<InlinePart>

const keptParts = (step: Exclude<Step, Readonly<{ kind: "removed" }>>) =>
  step.kind === "modified"
    ? step.parts
    : diffInline(step.kind === "added" ? "" : step.to.text, step.to.text)

const lineOf = (step: Step) =>
  step.kind === "removed"
    ? ({
        gap: step.from.gap,
        change: "removed",
        parts: diffInline(step.from.text, "")
      } satisfies DiffLine)
    : ({
        gap: step.to.gap,
        change: step.kind,
        parts: keptParts(step)
      } satisfies DiffLine)

const SAME_BREAK = { kind: "same", span: { kind: "break" } } as const

const joinLines = (lines: ReadonlyArray<DiffLine>) =>
  lines.flatMap((line, index) => [
    ...(index === 0
      ? []
      : Array.from({ length: line.gap + 1 }, () => SAME_BREAK)),
    ...line.parts
  ]) satisfies ReadonlyArray<InlinePart>

const pieceOf = (steps: ReadonlyArray<Step>) => {
  const [first] = steps
  if (first === undefined) return null
  const owner = first.kind === "removed" ? first.from : first.to
  const { frame, unit } = owner
  const lines = steps.map(lineOf)
  if (lines.every((line) => line.change === "same"))
    return {
      kind: "same",
      frame,
      unit,
      markdown:
        unit.kind === "paragraph"
          ? steps
              .flatMap((step) => (step.kind === "same" ? [step.to] : []))
              .map((atom, index) =>
                index === 0
                  ? atom.text
                  : `${"\\\n".repeat(atom.gap + 1)}${atom.text}`
              )
              .join("")
          : unit.markdown
    } satisfies Piece
  if (lines.some((line) => line.change === "same"))
    return { kind: "lines", frame, unit, lines } satisfies Piece
  const change = lines.every((line) => line.change === "added")
    ? "added"
    : lines.every((line) => line.change === "removed")
      ? "removed"
      : "modified"
  const modified = first.kind === "modified" ? first : null
  return {
    kind: "change",
    frame,
    unit,
    change,
    parts: change === "modified" ? joinLines(lines) : asWhole(joinLines(lines)),
    checkChanged:
      modified !== null &&
      modified.from.unit.kind === "task" &&
      modified.to.unit.kind === "task" &&
      modified.from.unit.checked !== modified.to.unit.checked
  } satisfies Piece
}

const piecesOf = (steps: ReadonlyArray<Step>) => {
  const keys = ownerKeys(steps)
  const pieces: Array<Piece> = []
  let start = 0
  for (let index = 1; index <= steps.length; index += 1) {
    if (index < steps.length && keys[index] === keys[start]) continue
    const piece = pieceOf(steps.slice(start, index))
    if (piece !== null) pieces.push(piece)
    start = index
  }
  return pieces
}

export function piecesBetween(from: string, to: string) {
  const fromSections = documentSections(from)
  const toSections = documentSections(to)
  const frames = pairFrames(fromSections, toSections)
  const blockTypes = new Map<string, string | null>([[PROSE, null]])
  for (const [index, section] of fromSections.entries())
    blockTypes.set(frames.from(index), section.blockType)
  for (const [index, section] of toSections.entries())
    blockTypes.set(frames.to(index), section.blockType)
  return {
    pieces: piecesOf(
      stepsOf(
        atomsOf(fromSections, frames.from),
        atomsOf(toSections, frames.to)
      )
    ),
    blockTypeOf: (frame: string) => blockTypes.get(frame) ?? null
  }
}
