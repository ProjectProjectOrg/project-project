import { parseMarkdown } from "./markdown-parser"

// Headings' anchors as GitHub makes them, so a link to `#check-the-room`
// works the same here and on GitHub: lower case, punctuation dropped, spaces
// as hyphens, and a heading that repeats an earlier one numbered (`-1`, `-2`).
export const headingAnchors = (texts: ReadonlyArray<string>) => {
  const seen = new Map<string, number>()
  return texts.map((text) => {
    const base = text
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
      .replace(/ /g, "-")
    let anchor = base
    while (seen.has(anchor)) {
      const count = (seen.get(base) ?? 0) + 1
      seen.set(base, count)
      anchor = `${base}-${count}`
    }
    seen.set(anchor, 0)
    return anchor
  })
}

type MarkdownNode = ReturnType<typeof parseMarkdown>["children"][number]

const textOf: (node: MarkdownNode) => string = (node) =>
  "value" in node
    ? node.value
    : "children" in node
      ? node.children.map(textOf).join("")
      : ""

// A doc's headings with the anchors its editor gives them: every heading at
// the top of the doc counts toward the numbering, as in the editor.
export const markdownHeadings = (markdown: string) => {
  const headings = parseMarkdown(markdown).children.flatMap((node) =>
    node.type === "heading" ? [{ depth: node.depth, text: textOf(node) }] : []
  )
  const anchors = headingAnchors(headings.map((heading) => heading.text))
  return headings.map(({ depth, text }, index) => ({
    depth,
    text,
    anchor: anchors[index]
  }))
}
