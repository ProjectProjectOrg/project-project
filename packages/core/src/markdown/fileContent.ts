import { sha256Hex } from "@pp/db/sha256"
import matter from "gray-matter"

export type FrontmatterValue =
  | string
  | number
  | boolean
  | null
  | Date
  | Uint8Array
  | ReadonlyArray<FrontmatterValue>
  | Frontmatter

export type Frontmatter = Readonly<{
  [key: string]: FrontmatterValue | undefined
}>

export const parseMarkdownFile = (content: string) => {
  const parsed = matter(content, {
    engines: {
      javascript: () => {
        throw new Error("JavaScript frontmatter is not supported")
      }
    }
  })
  const data: Frontmatter = parsed.data
  return { data, content: parsed.content }
}

export const markdownFileContent = (frontmatter: Frontmatter, body: string) => {
  const content = matter.stringify({ content: body }, frontmatter)
  return Object.keys(frontmatter).length === 0 && /^\uFEFF?---(?!-)/.test(body)
    ? `---\n---\n${content}`
    : content
}

export const COMMENTS_START = "<!-- comments:start -->"

export const ticketFileBody = (description: string, region: string) => {
  const text = description.replaceAll(
    COMMENTS_START,
    COMMENTS_START.replace("<", "&lt;")
  )
  return region ? `${text.replace(/\s+$/, "")}\n\n${region}` : text
}

export const descriptionContent = (body: string) => {
  const normalized = body
    .replace(/\r\n?/gu, "\n")
    .replace(/^(?:[ \t]*\n)+|(?:\n[ \t]*)+$/gu, "")
  return normalized.trim() === "" ? "" : normalized
}

export const MAX_DESCRIPTION_SNAPSHOT_BYTES = 512 * 1024

export const DESCRIPTION_HISTORY_FILE = /^history\/([0-9a-f]{64})\.md$/u

export const contentHash = (content: string) => sha256Hex(content)
