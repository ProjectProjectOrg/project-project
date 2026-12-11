import { parseMentionHref, type MentionType } from "@pp/shared"

export type Aligned<T> =
  | Readonly<{ kind: "same"; from: T; to: T }>
  | Readonly<{ kind: "removed"; from: T }>
  | Readonly<{ kind: "added"; to: T }>

const MAX_ALIGNMENT_CELLS = 250_000

export const align = <T extends object | string>(
  from: ReadonlyArray<T>,
  to: ReadonlyArray<T>,
  same: (a: T, b: T) => boolean
) => {
  let prefix = 0
  while (prefix < from.length && prefix < to.length) {
    const a = from[prefix]
    const b = to[prefix]
    if (a === undefined || b === undefined || !same(a, b)) break
    prefix += 1
  }
  let suffix = 0
  while (suffix < from.length - prefix && suffix < to.length - prefix) {
    const a = from[from.length - 1 - suffix]
    const b = to[to.length - 1 - suffix]
    if (a === undefined || b === undefined || !same(a, b)) break
    suffix += 1
  }
  const midFrom = from.slice(prefix, from.length - suffix)
  const midTo = to.slice(prefix, to.length - suffix)
  const steps: Array<Aligned<T>> = []
  for (let k = 0; k < prefix; k += 1) {
    const a = from[k]
    const b = to[k]
    if (a !== undefined && b !== undefined)
      steps.push({ kind: "same", from: a, to: b })
  }
  if ((midFrom.length + 1) * (midTo.length + 1) > MAX_ALIGNMENT_CELLS) {
    for (const removed of midFrom)
      steps.push({ kind: "removed", from: removed })
    for (const added of midTo) steps.push({ kind: "added", to: added })
  } else if (midFrom.length > 0 || midTo.length > 0) {
    const width = midTo.length + 1
    const common = new Uint32Array((midFrom.length + 1) * width)
    for (let i = midFrom.length - 1; i >= 0; i -= 1)
      for (let j = midTo.length - 1; j >= 0; j -= 1) {
        const a = midFrom[i]
        const b = midTo[j]
        common[i * width + j] =
          a !== undefined && b !== undefined && same(a, b)
            ? (common[(i + 1) * width + j + 1] ?? 0) + 1
            : Math.max(
                common[(i + 1) * width + j] ?? 0,
                common[i * width + j + 1] ?? 0
              )
      }
    let i = 0
    let j = 0
    while (i < midFrom.length || j < midTo.length) {
      const removed = midFrom[i]
      const added = midTo[j]
      if (
        removed !== undefined &&
        added !== undefined &&
        same(removed, added)
      ) {
        steps.push({ kind: "same", from: removed, to: added })
        i += 1
        j += 1
      } else if (
        removed !== undefined &&
        (added === undefined ||
          (common[(i + 1) * width + j] ?? 0) >=
            (common[i * width + j + 1] ?? 0))
      ) {
        steps.push({ kind: "removed", from: removed })
        i += 1
      } else if (added !== undefined) {
        steps.push({ kind: "added", to: added })
        j += 1
      }
    }
  }
  for (let k = suffix - 1; k >= 0; k -= 1) {
    const a = from[from.length - 1 - k]
    const b = to[to.length - 1 - k]
    if (a !== undefined && b !== undefined)
      steps.push({ kind: "same", from: a, to: b })
  }
  return steps satisfies ReadonlyArray<Aligned<T>>
}

export type InlineMarks = Readonly<{
  strong?: boolean
  em?: boolean
  strike?: boolean
  href?: string
}>

export type InlineSpan =
  | Readonly<{ kind: "text"; text: string; marks?: InlineMarks }>
  | Readonly<{ kind: "code"; text: string }>
  | Readonly<{ kind: "mention"; type: MentionType; id: string; label: string }>
  | Readonly<{ kind: "break" }>

export type InlinePart = Readonly<{
  kind: "same" | "added" | "removed"
  span: InlineSpan
}>

const tokens = (text: string) => text.split(/(\s+)/u).filter((t) => t !== "")

const sameMarks = (a?: InlineMarks, b?: InlineMarks) =>
  Boolean(a?.strong) === Boolean(b?.strong) &&
  Boolean(a?.em) === Boolean(b?.em) &&
  Boolean(a?.strike) === Boolean(b?.strike) &&
  (a?.href ?? undefined) === (b?.href ?? undefined)

const sameSpan = (a: InlineSpan, b: InlineSpan) => {
  if (a.kind !== b.kind) return false
  if (a.kind === "break") return true
  if (a.kind === "code" && b.kind === "code") return a.text === b.text
  if (a.kind === "mention" && b.kind === "mention")
    return a.type === b.type && a.id === b.id && a.label === b.label
  if (a.kind === "text" && b.kind === "text")
    return a.text === b.text && sameMarks(a.marks, b.marks)
  return false
}

const isWordChar = (ch: string | undefined) =>
  ch !== undefined && /[\p{L}\p{N}]/u.test(ch)

const withMark = (marks: InlineMarks | undefined, extra: InlineMarks) =>
  ({ ...marks, ...extra }) satisfies InlineMarks

const findClosingEm = (text: string, ch: "*" | "_", from: number) => {
  let at = text.indexOf(ch, from)
  while (at !== -1) {
    const validBoundary = ch === "*" || !isWordChar(text[at + 1])
    if (text[at - 1] !== " " && validBoundary) return at
    at = text.indexOf(ch, at + 1)
  }
  return -1
}

const pushInlineTokens = (
  text: string,
  out: Array<InlineSpan>,
  marks?: InlineMarks
) => {
  const pushPlain = (chunk: string) => {
    for (const word of tokens(chunk))
      out.push(
        marks === undefined
          ? { kind: "text", text: word }
          : { kind: "text", text: word, marks }
      )
  }
  let plain = ""
  let i = 0
  const flush = () => {
    if (plain !== "") {
      pushPlain(plain)
      plain = ""
    }
  }
  while (i < text.length) {
    const ch = text[i]
    if (ch === "\n") {
      flush()
      out.push({ kind: "break" })
      i += 1
      continue
    }
    if (ch === "\\" && i + 1 < text.length) {
      plain += text[i + 1]
      i += 2
      continue
    }
    if (ch === "`") {
      let ticks = 1
      while (text[i + ticks] === "`") ticks += 1
      const delim = "`".repeat(ticks)
      const close = text.indexOf(delim, i + ticks)
      if (close !== -1) {
        flush()
        const raw = text.slice(i + ticks, close)
        const content =
          raw.length >= 2 &&
          raw.startsWith(" ") &&
          raw.endsWith(" ") &&
          raw.trim() !== ""
            ? raw.slice(1, -1)
            : raw
        out.push({ kind: "code", text: content })
        i = close + ticks
        continue
      }
    }
    if (ch === "[") {
      const closeBracket = text.indexOf("]", i + 1)
      if (closeBracket !== -1 && text[closeBracket + 1] === "(") {
        const closeParen = text.indexOf(")", closeBracket + 2)
        if (closeParen !== -1) {
          const label = text.slice(i + 1, closeBracket)
          const href = text.slice(closeBracket + 2, closeParen).trim()
          if (label !== "" && href !== "" && !/\s/u.test(href)) {
            flush()
            const mention = parseMentionHref(href)
            if (mention !== null)
              out.push({
                kind: "mention",
                type: mention.type,
                id: mention.id,
                label
              })
            else pushInlineTokens(label, out, withMark(marks, { href }))
            i = closeParen + 1
            continue
          }
        }
      }
    }
    const pair = text.slice(i, i + 2)
    if (
      pair === "**" ||
      pair === "~~" ||
      (pair === "__" && !isWordChar(text[i - 1]))
    ) {
      const close = text.indexOf(pair, i + 2)
      const boundaryOk = pair !== "__" || !isWordChar(text[close + 2])
      if (
        close > i + 2 &&
        boundaryOk &&
        text[i + 2] !== " " &&
        text[close - 1] !== " "
      ) {
        flush()
        const inner = text.slice(i + 2, close)
        const nextMarks =
          pair === "~~"
            ? withMark(marks, { strike: true })
            : withMark(marks, { strong: true })
        pushInlineTokens(inner, out, nextMarks)
        i = close + 2
        continue
      }
    }
    if (
      (ch === "*" || (ch === "_" && !isWordChar(text[i - 1]))) &&
      text[i + 1] !== ch &&
      text[i + 1] !== " "
    ) {
      const close = findClosingEm(text, ch, i + 1)
      if (close > i + 1) {
        flush()
        pushInlineTokens(
          text.slice(i + 1, close),
          out,
          withMark(marks, { em: true })
        )
        i = close + 1
        continue
      }
    }
    plain += ch
    i += 1
  }
  flush()
}

export const parseInlineTokens = (text: string) => {
  const out: Array<InlineSpan> = []
  pushInlineTokens(text, out)
  return out satisfies ReadonlyArray<InlineSpan>
}

export function diffInline(from: string, to: string) {
  const parts: Array<InlinePart> = []
  const push = (kind: InlinePart["kind"], span: InlineSpan) => {
    const last = parts.at(-1)
    if (
      last?.kind === kind &&
      last.span.kind === "text" &&
      span.kind === "text" &&
      sameMarks(last.span.marks, span.marks)
    ) {
      parts[parts.length - 1] = {
        kind,
        span:
          last.span.marks === undefined
            ? { kind: "text", text: last.span.text + span.text }
            : {
                kind: "text",
                text: last.span.text + span.text,
                marks: last.span.marks
              }
      }
      return
    }
    parts.push({ kind, span })
  }
  for (const step of align(
    parseInlineTokens(from),
    parseInlineTokens(to),
    sameSpan
  )) {
    if (step.kind === "same") push("same", step.to)
    else if (step.kind === "removed") push("removed", step.from)
    else push("added", step.to)
  }
  return parts satisfies ReadonlyArray<InlinePart>
}

export type InlineLineGroup = Readonly<{
  changed: boolean
  tone: "changed" | "removed"
  lines: ReadonlyArray<ReadonlyArray<InlinePart>>
}>

const isVisibleContent = (part: InlinePart) =>
  part.span.kind !== "text" || part.span.text.trim() !== ""

export function groupInlineLines(parts: ReadonlyArray<InlinePart>) {
  const rawLines: Array<Array<InlinePart>> = [[]]
  for (const part of parts) {
    if (part.span.kind === "break") {
      if (part.kind !== "removed") rawLines.push([])
      continue
    }
    if (
      part.kind === "removed" &&
      part.span.kind === "text" &&
      part.span.text.trim() === ""
    )
      continue
    rawLines[rawLines.length - 1]?.push(part)
  }
  if (rawLines.length <= 1) return null
  const hasContent = rawLines.map((line) => line.some(isVisibleContent))
  const lineChanged = rawLines.map((line) =>
    line.some((part) => part.kind !== "same" && isVisibleContent(part))
  )
  const barred = rawLines.map((_, index) => {
    if (hasContent[index]) return lineChanged[index] ?? false
    let prev = index - 1
    while (prev >= 0 && !hasContent[prev]) prev -= 1
    let next = index + 1
    while (next < rawLines.length && !hasContent[next]) next += 1
    return (
      prev >= 0 &&
      next < rawLines.length &&
      (lineChanged[prev] ?? false) &&
      (lineChanged[next] ?? false)
    )
  })
  if (!barred.some(Boolean) || barred.every(Boolean)) return null
  const groups: Array<{
    changed: boolean
    lines: Array<ReadonlyArray<InlinePart>>
  }> = []
  for (const [index, line] of rawLines.entries()) {
    const changed = barred[index] ?? false
    const last = groups.at(-1)
    if (last !== undefined && last.changed === changed) last.lines.push(line)
    else groups.push({ changed, lines: [line] })
  }
  return groups.map((group) => {
    const changedParts = group.lines
      .flat()
      .filter((part) => part.kind !== "same" && isVisibleContent(part))
    const removedOnly =
      group.changed &&
      changedParts.length > 0 &&
      changedParts.every((part) => part.kind === "removed")
    return {
      changed: group.changed,
      tone: removedOnly ? "removed" : "changed",
      lines: group.lines
    } satisfies InlineLineGroup
  })
}
