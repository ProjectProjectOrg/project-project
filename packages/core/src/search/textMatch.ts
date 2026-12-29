import {
  foldText,
  type TextRange,
  type TicketTextSnippet,
  unescapeMarkdown
} from "@pp/shared"

import {
  parseCommentsRegion,
  splitDescriptionAndCommentsRegion,
  type CommentBlockAuthor
} from "../comments/comments-region"

export type TextSource = Readonly<{
  title: string
  body: string
}>

export type TextMatch =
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
  ...new Set(
    [...foldText(query).matchAll(/["“”]([^"“”]*)["“”]?|[^\s"“”]+/g)].flatMap(
      ([word, phrase]) => (phrase ?? word).trim().split(/\s+/).join(" ") || []
    )
  )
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
  foldText(url)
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

const isWordChar = (text: string, index: number) =>
  WORD_CHAR.test(text[index] ?? "")

const wordStartIndex = (lower: string, word: string) => {
  let at = lower.indexOf(word)
  while (at > 0 && isWordChar(lower, at - 1)) at = lower.indexOf(word, at + 1)
  return at
}

const wholeWordIndex = (lower: string, word: string) => {
  let at = wordStartIndex(lower, word)
  while (
    at !== -1 &&
    (isWordChar(lower, at - 1) || isWordChar(lower, at + word.length))
  ) {
    at = lower.indexOf(word, at + 1)
  }
  return at
}

const togetherIndex = (lower: string, words: ReadonlyArray<string>) =>
  words.length > 1 ? wordStartIndex(lower, words.join(" ")) : -1

const rangesIn = (text: string, words: ReadonlyArray<string>) => {
  const lower = foldText(text)
  let start = togetherIndex(lower, words)
  if (start !== -1) {
    return words.map((word) => {
      const from = start
      start += word.length + 1
      return [from, from + word.length] satisfies TextRange
    })
  }
  return words
    .flatMap((word) => {
      const whole = wholeWordIndex(lower, word)
      const at = whole === -1 ? wordStartIndex(lower, word) : whole
      return at === -1
        ? []
        : ([[at, at + word.length]] satisfies ReadonlyArray<TextRange>)
    })
    .toSorted((a, b) => a[0] - b[0])
}

const WHOLE_WORD = 20
const FOUND_WORD = 40
const TOGETHER = 30
const DESCRIPTION_LEAD = 5

const closeness = (
  text: string,
  words: ReadonlyArray<string>,
  ranges: ReadonlyArray<TextRange>
) => {
  const whole = ranges.filter(([, end]) => !isWordChar(text, end)).length
  const together = togetherIndex(foldText(text), words) !== -1
  return (
    (ranges.length * FOUND_WORD + whole * WHOLE_WORD) / words.length +
    (together ? TOGETHER : 0)
  )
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

const STARTS_BLOCK = /^\s*(#{1,6}\s|>|[-*+]\s|\d+\.\s|\||<)/

const visibleLines = (
  text: string,
  author: CommentBlockAuthor | null,
  searchLinks: boolean
) => {
  const lines: Array<Line> = []
  let fenced = false
  let wrapped: Line | undefined
  for (const raw of text.split("\n")) {
    const above = wrapped
    wrapped = undefined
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
    const links = searchLinks ? linkTargets(raw) : []
    const heading = /^\s*#{1,6}\s/.test(raw)
    const continues = above !== undefined && !STARTS_BLOCK.test(raw)
    if (continues) lines.pop()
    const shown = continues
      ? {
          ...above,
          text: `${above.text} ${line}`,
          links: [...above.links, ...links]
        }
      : { text: line, links, heading, author }
    lines.push(shown)
    if (!heading) wrapped = shown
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
    const weight =
      closeness(line.text, words, ranges) + linked - (line.heading ? 1 : 0)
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
const FOLDS_TO_ASCII = /[\u0300-\u036f\u00c0-\u024f\u1e00-\u1eff\u212a\u212b]/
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

export const rawTextFilter = (terms: ReadonlyArray<string>) => {
  const words = terms.flatMap((term) => term.split(" "))
  if (words.length === 0) return () => false
  if (words.some((word) => word.includes("://"))) return () => true
  const apostrophe = words.some((word) => word.includes("'"))
  const patterns = words.every((word) => ASCII_WORD.test(word))
    ? words.map((word) => ({ word, pattern: new RegExp(word, "i") }))
    : null
  return (raw: string) => {
    if (!titleIsLiteralFor(raw, apostrophe)) return true
    if (patterns !== null) {
      const missing = patterns.filter((item) => !item.pattern.test(raw))
      if (missing.length === 0) return true
      if (!FOLDS_TO_ASCII.test(raw)) {
        return MARKUP.test(raw) && foundInVisibleLines(raw, missing)
      }
    }
    const lower = foldText(raw)
    const missing = words.filter((word) => !lower.includes(word))
    if (missing.length === 0) return true
    if (!MARKUP.test(raw)) return false
    const visible = foldText(visibleText(raw))
    return missing.every((word) => visible.includes(word))
  }
}

const SIMPLE_YAML_SCALAR = /^(?!['"|>[{&*!%@`?#-])[^\n\r#]*$/
const YAML_RESERVED =
  /^(?:true|false|yes|no|on|off|null|~|[+-]?(?:\d+\.?\d*|\.\d+))$/i

const decodeFastYamlString = (rawValue: string) => {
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

export const tryParseTicketTextFast = (raw: string) => {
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

export const matchText = (
  { title, body }: TextSource,
  words: ReadonlyArray<string>
) => {
  if (words.length === 0) return null
  const source = { title: title.normalize("NFC"), body: body.normalize("NFC") }
  const inTitle = rangesIn(source.title, words)
  if (inTitle.length === words.length)
    return {
      where: "title",
      score: 300 + closeness(source.title, words, inTitle)
    } satisfies TextMatch

  const lower = foldText(`${source.title}\n${source.body}`)
  let missing = words
    .flatMap((word) => word.split(" "))
    .filter((word) => !word.includes("://") && !lower.includes(word))
  if (missing.length > 0) {
    if (!/`|\[|\*\*|__/.test(source.body)) return null
    for (const line of source.body.split("\n")) {
      if (!/`|\[|\*\*|__/.test(line)) continue
      const visible = foldText(plainLine(line))
      missing = missing.filter((word) => !visible.includes(word))
      if (missing.length === 0) break
    }
    if (missing.length > 0) return null
  }

  const searchLinks = words.some((word) => word.includes("://"))
  const maxWeight = FOUND_WORD + WHOLE_WORD + (words.length > 1 ? TOGETHER : 0)
  const { description, region } = splitDescriptionAndCommentsRegion(source.body)
  const descLines = visibleLines(description, null, searchLinks)
  const descHaystack = foldText(
    [source.title, ...descLines.map((line) => line.text)].join("\n")
  )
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
    (missingInDesc.length > 0 ||
      descBest === null ||
      descBest.weight < maxWeight)
  ) {
    const commentLines = parseCommentsRegion(region).flatMap((comment) =>
      visibleLines(comment.body, comment.author, searchLinks)
    )
    if (missingInDesc.length > 0) {
      const commentHaystack = foldText(
        commentLines.map((line) => line.text).join("\n")
      )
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
      (best === null || commentBest.weight > best.weight + DESCRIPTION_LEAD)
    ) {
      best = commentBest
    }
  } else if (missingInDesc.length > 0) {
    return null
  }

  if (best === null) return null
  const score = best.weight + (inTitle.length * 10) / words.length
  const snippet = clip(best.line.text, best.ranges)
  return best.line.author === null
    ? ({
        where: "description",
        score: score + DESCRIPTION_LEAD,
        snippet
      } satisfies TextMatch)
    : ({
        where: "comment",
        score,
        author: best.line.author,
        snippet
      } satisfies TextMatch)
}
