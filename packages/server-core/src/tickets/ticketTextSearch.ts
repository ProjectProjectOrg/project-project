import {
  type TextRange,
  type TicketTextSnippet,
  unescapeMarkdown
} from "@pp/shared"

import {
  parseCommentsRegion,
  splitDescriptionAndCommentsRegion,
  type CommentBlockAuthor
} from "../comments/comments-region"

export type TicketTextSource = Readonly<{
  title: string
  body: string
}>

export type TicketTextMatch =
  | Readonly<{ where: "title"; score: number }>
  | Readonly<{
      where: "description"
      score: number
      snippet: TicketTextSnippet
    }>
  | Readonly<{
      where: "comment"
      score: number
      author: CommentBlockAuthor
      snippet: TicketTextSnippet
    }>

const SNIPPET_LENGTH = 120
const SNIPPET_LEAD = 40

export const searchWords = (query: string) => [
  ...new Set(query.trim().toLowerCase().split(/\s+/).filter(Boolean))
]

const plainProse = (text: string) => {
  if (!/\[|\*\*|__/.test(text)) return text
  return text
    .replace(/\[([^\]]*)\]\(mention:[^)]*\)/g, "@$1")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__)/g, "")
}

const plainLine = (line: string) => {
  const text = line.replace(
    /^\s*(#{1,6}\s+|>\s+|[-*+]\s+(\[[ xX]\]\s+)?|\d+\.\s+)/,
    ""
  )
  if (!text.includes("`")) return plainProse(text).trim()
  return text
    .split(/(`[^`]+`)/)
    .map((part) =>
      part.startsWith("`") ? part.slice(1, -1) : plainProse(part)
    )
    .join("")
    .trim()
}

const linkKey = (url: string) =>
  url
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/$/, "")

const linkTargets = (line: string) =>
  [...line.matchAll(/\]\((?!mention:)((?:\\.|[^)\s\\])+)[^)]*\)/g)].map(
    ([, target]) => linkKey(unescapeMarkdown(target ?? ""))
  )

const linkedCount = (
  links: ReadonlyArray<string>,
  words: ReadonlyArray<string>
) =>
  words.filter((word) => {
    const key = word.includes("://") ? linkKey(word) : ""
    return key !== "" && links.some((link) => link.startsWith(key))
  }).length

const isFence = (line: string) => /^\s*(```|~~~)/.test(line)

const isNoise = (line: string) =>
  line === "" || /^<\/?block\b/.test(line) || line.startsWith("<!--")

const WORD_CHAR = /[\p{L}\p{N}]/u

const wordStartIndex = (lower: string, word: string) => {
  let at = lower.indexOf(word)
  while (at > 0 && WORD_CHAR.test(lower[at - 1] ?? "")) {
    at = lower.indexOf(word, at + 1)
  }
  return at
}

const rangesIn = (text: string, words: ReadonlyArray<string>) => {
  const lower = text.toLowerCase()
  return words
    .flatMap((word) => {
      const at = wordStartIndex(lower, word)
      return at === -1
        ? []
        : ([[at, at + word.length]] satisfies ReadonlyArray<TextRange>)
    })
    .toSorted((a, b) => a[0] - b[0])
}

const clip = (text: string, ranges: ReadonlyArray<TextRange>) => {
  if (text.length <= SNIPPET_LENGTH)
    return { text, ranges } satisfies TicketTextSnippet
  const first = ranges[0]?.[0] ?? 0
  const start = Math.max(
    0,
    Math.min(first - SNIPPET_LEAD, text.length - SNIPPET_LENGTH)
  )
  const end = Math.min(text.length, start + SNIPPET_LENGTH)
  const lead = start > 0 ? "…" : ""
  const shift = lead.length - start
  return {
    text: `${lead}${text.slice(start, end)}${end < text.length ? "…" : ""}`,
    ranges: ranges.flatMap(([from, to]) =>
      from >= start && to <= end
        ? ([[from + shift, to + shift]] satisfies ReadonlyArray<TextRange>)
        : []
    )
  } satisfies TicketTextSnippet
}

type Line = Readonly<{
  text: string
  links: ReadonlyArray<string>
  heading: boolean
  author: CommentBlockAuthor | null
}>

const visibleLines = (
  text: string,
  author: CommentBlockAuthor | null,
  searchLinks: boolean
) => {
  const lines: Array<Line> = []
  let fenced = false
  for (const raw of text.split("\n")) {
    if (isFence(raw)) {
      fenced = !fenced
      continue
    }
    if (fenced) {
      const code = raw.trim()
      if (code !== "") {
        lines.push({ text: code, links: [], heading: false, author })
      }
      continue
    }
    const line = plainLine(raw)
    if (isNoise(line)) continue
    lines.push({
      text: line,
      links: searchLinks ? linkTargets(raw) : [],
      heading: /^\s*#{1,6}\s/.test(raw),
      author
    })
  }
  return lines
}

type Candidate = Readonly<{
  line: Line
  ranges: ReadonlyArray<TextRange>
  weight: number
}>

const bestLine = (lines: ReadonlyArray<Line>, words: ReadonlyArray<string>) =>
  lines.reduce<Candidate | null>((best, line) => {
    const ranges = rangesIn(line.text, words)
    const linked = linkedCount(line.links, words)
    if (ranges.length === 0 && linked === 0) return best
    const weight = ranges.length * 4 + linked - (line.heading ? 1 : 0)
    return best === null || weight > best.weight
      ? { line, ranges, weight }
      : best
  }, null)

const visibleText = (text: string) => text.split("\n").map(plainLine).join("\n")

const FRONTMATTER = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/
const TITLE = /^title:[ \t]*(\S)/m

const titleIsLiteralFor = (raw: string, apostrophe: boolean) => {
  const frontmatter = FRONTMATTER.exec(raw)?.[1]
  if (frontmatter === undefined) return false
  const start = TITLE.exec(frontmatter)?.[1]
  if (start === undefined) return false
  if (start === "'") return !apostrophe
  if (start === '"') return !frontmatter.includes("\\")
  return !"!&*{[%@`".includes(start)
}

const ASCII_WORD = /^[a-z0-9]+$/
const LOWERS_TO_ASCII = /[\u0130\u212A]/
const MARKUP = /`|\]\(|\*\*|__/
const INLINE_MARKUP_GLOBAL = /`|\]\(|\*\*|__/g

const hasAsciiSubsequence = (
  text: string,
  start: number,
  end: number,
  lowerWord: string
) => {
  let wi = 0
  const wlen = lowerWord.length
  let target = lowerWord.charCodeAt(0)
  for (let i = start; i < end; i++) {
    let ch = text.charCodeAt(i)
    if (ch >= 65 && ch <= 90) ch += 32
    if (ch === target) {
      wi++
      if (wi === wlen) return true
      target = lowerWord.charCodeAt(wi)
    }
  }
  return false
}

const foundInVisibleLines = (
  raw: string,
  missing: ReadonlyArray<Readonly<{ word: string; pattern: RegExp }>>
) => {
  let left = missing
  INLINE_MARKUP_GLOBAL.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = INLINE_MARKUP_GLOBAL.exec(raw)) !== null) {
    const lineStart = raw.lastIndexOf("\n", match.index) + 1
    const newline = raw.indexOf("\n", match.index)
    const lineEnd = newline === -1 ? raw.length : newline
    let maybeMatches = false
    for (const item of left) {
      if (hasAsciiSubsequence(raw, lineStart, lineEnd, item.word)) {
        maybeMatches = true
        break
      }
    }
    if (maybeMatches) {
      const visible = plainLine(raw.slice(lineStart, lineEnd))
      left = left.filter((item) => !item.pattern.test(visible))
      if (left.length === 0) return true
    }
    if (newline === -1) break
    INLINE_MARKUP_GLOBAL.lastIndex = lineEnd + 1
  }
  return false
}

export const rawTextFilter = (words: ReadonlyArray<string>) => {
  if (words.length === 0) return () => false
  if (words.some((word) => word.includes("://"))) return () => true
  const apostrophe = words.some((word) => word.includes("'"))
  const patterns = words.every((word) => ASCII_WORD.test(word))
    ? words.map((word) => ({ word, pattern: new RegExp(word, "i") }))
    : null
  return (raw: string) => {
    if (!titleIsLiteralFor(raw, apostrophe)) return true
    if (patterns !== null && !LOWERS_TO_ASCII.test(raw)) {
      const missing = patterns.filter((item) => !item.pattern.test(raw))
      if (missing.length === 0) return true
      if (!MARKUP.test(raw)) return false
      return foundInVisibleLines(raw, missing)
    }
    const lower = raw.toLowerCase()
    const missing = words.filter((word) => !lower.includes(word))
    if (missing.length === 0) return true
    if (!MARKUP.test(raw)) return false
    const visible = visibleText(raw).toLowerCase()
    return missing.every((word) => visible.includes(word))
  }
}

const SIMPLE_YAML_SCALAR = /^(?!['"|>[{&*!%@`?#-])[^\n\r#]*$/
const YAML_RESERVED = /^(?:true|false|yes|no|on|off|null|~|[+-]?(?:\d+\.?\d*|\.\d+))$/i

const decodeFastYamlString = (rawValue: string): string | null => {
  const trimmed = rawValue.trim()
  if (trimmed === "") return null
  if (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) {
    return trimmed.slice(1, -1).replaceAll("''", "'")
  }
  if (
    SIMPLE_YAML_SCALAR.test(trimmed) &&
    !trimmed.includes(": ") &&
    !YAML_RESERVED.test(trimmed)
  ) {
    return trimmed
  }
  return null
}

const SIMPLE_TOKEN = /^[a-z0-9_-]+$/

export const tryParseTicketTextFast = (
  raw: string
): Readonly<{
  title: string
  status: string
  type: string | null
  archived: boolean
  body: string
}> | null => {
  const startOffset = raw.charCodeAt(0) === 0xfeff ? 1 : 0
  if (
    raw.charCodeAt(startOffset) !== 45 ||
    raw.charCodeAt(startOffset + 1) !== 45 ||
    raw.charCodeAt(startOffset + 2) !== 45
  ) {
    return null
  }
  const firstNl = raw.indexOf("\n", startOffset + 3)
  if (firstNl === -1) return null
  const openExtra = raw.slice(startOffset + 3, firstNl).trim()
  if (openExtra !== "") return null

  const closeIdx = raw.indexOf("\n---", firstNl)
  if (closeIdx === -1) return null
  const afterClose = closeIdx + 4
  const nextCh = raw.charCodeAt(afterClose)
  let bodyStart: number
  if (afterClose === raw.length) {
    bodyStart = raw.length
  } else if (nextCh === 10) {
    bodyStart = afterClose + 1
  } else if (nextCh === 13 && raw.charCodeAt(afterClose + 1) === 10) {
    bodyStart = afterClose + 2
  } else {
    return null
  }

  let title: string | null = null
  let status: string | null = null
  let type: string | null | undefined = undefined
  let archived = false

  let pos = firstNl + 1
  while (pos < closeIdx) {
    const nl = raw.indexOf("\n", pos)
    const lineEnd = nl === -1 || nl > closeIdx ? closeIdx : nl
    const line =
      lineEnd > pos && raw.charCodeAt(lineEnd - 1) === 13
        ? raw.slice(pos, lineEnd - 1)
        : raw.slice(pos, lineEnd)
    const nextPos = lineEnd + 1
    const nextLineIndented =
      nextPos < closeIdx &&
      (raw.charCodeAt(nextPos) === 32 || raw.charCodeAt(nextPos) === 9)

    if (line.startsWith("title:")) {
      if (nextLineIndented) return null
      title = decodeFastYamlString(line.slice(6))
      if (title === null) return null
    } else if (line.startsWith("status:")) {
      if (nextLineIndented) return null
      const v = decodeFastYamlString(line.slice(7))
      if (v === null || !SIMPLE_TOKEN.test(v)) return null
      status = v
    } else if (line.startsWith("type:")) {
      if (nextLineIndented) return null
      const trimmed = line.slice(5).trim()
      if (trimmed === "" || trimmed === "null" || trimmed === "~") {
        type = null
      } else {
        const v = decodeFastYamlString(trimmed)
        if (v === null || !SIMPLE_TOKEN.test(v)) return null
        type = v
      }
    } else if (line.startsWith("archivedAt:")) {
      if (nextLineIndented) return null
      const trimmed = line.slice(11).trim()
      if (trimmed !== "" && trimmed !== "null" && trimmed !== "~") {
        archived = true
      }
    }
    pos = nextPos
  }

  if (title === null || status === null) return null
  return {
    title,
    status,
    type: type === undefined ? null : type,
    archived,
    body: raw.slice(bodyStart)
  }
}

export const matchTicketText = (
  source: TicketTextSource,
  words: ReadonlyArray<string>
) => {
  if (words.length === 0) return null
  const inTitle = rangesIn(source.title, words).length
  if (inTitle === words.length)
    return { where: "title", score: 300 } satisfies TicketTextMatch

  const lower = `${source.title}\n${source.body}`.toLowerCase()
  let missing = words.filter(
    (word) => !word.includes("://") && !lower.includes(word)
  )
  if (missing.length > 0) {
    if (!/`|\[|\*\*|__/.test(source.body)) return null
    for (const line of source.body.split("\n")) {
      if (!/`|\[|\*\*|__/.test(line)) continue
      const visible = plainLine(line).toLowerCase()
      missing = missing.filter((word) => !visible.includes(word))
      if (missing.length === 0) break
    }
    if (missing.length > 0) return null
  }

  const searchLinks = words.some((word) => word.includes("://"))
  const linkWordCount = searchLinks
    ? words.filter((word) => word.includes("://")).length
    : 0
  const maxWeight = words.length * 4 + linkWordCount
  const { description, region } = splitDescriptionAndCommentsRegion(source.body)
  const descLines = visibleLines(description, null, searchLinks)
  const descHaystack = [source.title, ...descLines.map((line) => line.text)]
    .join("\n")
    .toLowerCase()
  const descLinks = searchLinks ? descLines.flatMap((line) => line.links) : []
  const missingInDesc = words.filter(
    (word) =>
      wordStartIndex(descHaystack, word) === -1 &&
      (!searchLinks || linkedCount(descLinks, [word]) !== 1)
  )
  const descBest = bestLine(descLines, words)

  let best = descBest
  if (
    region !== "" &&
    (missingInDesc.length > 0 || descBest === null || descBest.weight < maxWeight)
  ) {
    const commentLines = parseCommentsRegion(region).flatMap((comment) =>
      visibleLines(comment.body, comment.author, searchLinks)
    )
    if (missingInDesc.length > 0) {
      const commentHaystack = commentLines
        .map((line) => line.text)
        .join("\n")
        .toLowerCase()
      const commentLinks = searchLinks
        ? commentLines.flatMap((line) => line.links)
        : []
      const foundInComments = (word: string) =>
        wordStartIndex(commentHaystack, word) !== -1 ||
        (searchLinks && linkedCount(commentLinks, [word]) === 1)
      if (!missingInDesc.every(foundInComments)) return null
    }
    const commentBest = bestLine(commentLines, words)
    if (
      commentBest !== null &&
      (best === null || commentBest.weight > best.weight)
    ) {
      best = commentBest
    }
  } else if (missingInDesc.length > 0) {
    return null
  }

  if (best === null) return null
  const score = best.ranges.length * 10 + inTitle
  const snippet = clip(best.line.text, best.ranges)
  return best.line.author === null
    ? ({
        where: "description",
        score: 200 + score,
        snippet
      } satisfies TicketTextMatch)
    : ({
        where: "comment",
        score: 100 + score,
        author: best.line.author,
        snippet
      } satisfies TicketTextMatch)
}
