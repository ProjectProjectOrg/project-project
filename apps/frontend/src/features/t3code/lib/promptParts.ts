import { T3CODE_PROMPT_FIELDS, type T3CodePromptField } from "@pp/shared"

export type PromptPart =
  | Readonly<{ kind: "text"; text: string }>
  | Readonly<{ kind: "field"; field: T3CodePromptField }>
  | Readonly<{ kind: "skill"; text: string }>

const FIELD = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g
const SKILL = /(^|\s)(\$[A-Za-z][\w:-]*)(?=\s|$)/g

const asField = (name: string) =>
  T3CODE_PROMPT_FIELDS.find((field) => field === name) ?? null

const skillParts = (text: string) => {
  const parts: Array<PromptPart> = []
  let last = 0
  for (const match of text.matchAll(SKILL)) {
    const start = (match.index ?? 0) + (match[1]?.length ?? 0)
    if (start > last)
      parts.push({ kind: "text", text: text.slice(last, start) })
    parts.push({ kind: "skill", text: match[2] ?? "" })
    last = start + (match[2]?.length ?? 0)
  }
  if (last < text.length) parts.push({ kind: "text", text: text.slice(last) })
  return parts
}

/**
 * One line of a template as the editor shows it: known `{{fields}}` become
 * field chips, `$skill` tokens skills, the rest text. An unknown placeholder
 * stays text, so saving reports it.
 */
export const parsePromptLine = (line: string) => {
  const parts: Array<PromptPart> = []
  let last = 0
  for (const match of line.matchAll(FIELD)) {
    const field = asField(match[1] ?? "")
    if (field === null) continue
    const start = match.index ?? 0
    parts.push(...skillParts(line.slice(last, start)))
    parts.push({ kind: "field", field })
    last = start + match[0].length
  }
  parts.push(...skillParts(line.slice(last)))
  return parts
}

export const parsePrompt = (template: string) =>
  template.split("\n").map(parsePromptLine)

/**
 * Whether text follows the last skill. T3 Code expands only the last skill
 * and hands it everything after it as input, so that's worth saying.
 */
export const textAfterLastSkill = (template: string) => {
  const matches = [...template.matchAll(SKILL)]
  const last = matches.at(-1)
  if (last === undefined) return false
  const end = (last.index ?? 0) + last[0].length
  return template.slice(end).trim() !== ""
}

export type PreviewPart = Readonly<{
  kind: "text" | "value" | "skill"
  text: string
}>

const blank = (line: ReadonlyArray<PreviewPart>) =>
  line.every((part) => part.text.trim() === "")

/**
 * The template filled with `values` for the preview, as lines of parts, so
 * the values that came from fields can be marked. Blank runs collapse to
 * one empty line and the ends are trimmed, as in the prompt T3 Code gets.
 */
export const previewLines = (
  template: string,
  values: Readonly<Record<T3CodePromptField, string>>
) => {
  const lines = parsePrompt(template).flatMap((parts) => {
    const filled = parts.map((part) =>
      part.kind === "field"
        ? ({ kind: "value", text: values[part.field] } satisfies PreviewPart)
        : ({ kind: part.kind, text: part.text } satisfies PreviewPart)
    )
    // A value with line breaks (a description) spans several lines.
    const split: Array<Array<PreviewPart>> = [[]]
    for (const part of filled) {
      part.text.split("\n").forEach((piece, index) => {
        if (index > 0) split.push([])
        if (piece !== "") split.at(-1)?.push({ kind: part.kind, text: piece })
      })
    }
    return split
  })
  const collapsed = lines.filter(
    (line, index) => !blank(line) || !blank(lines[index - 1] ?? [])
  )
  const first = collapsed.findIndex((line) => !blank(line))
  const last = collapsed.findLastIndex((line) => !blank(line))
  return first === -1 ? [] : collapsed.slice(first, last + 1)
}
