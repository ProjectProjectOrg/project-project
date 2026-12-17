import type { Element, ElementContent, Root } from "hast"

const isBlank = (child: ElementContent) =>
  child.type === "text" && child.value.trim() === ""

const isTicketLink = (child: ElementContent): child is Element =>
  child.type === "element" &&
  child.tagName === "a" &&
  String(child.properties.href).startsWith("mention:ticket/")

// Marks a ticket link that is the only thing in its paragraph or list item
// (spaces aside) and that paragraph, so the renderer shows the ticket as
// its row instead of a chip in the text, as the editor does.
const mark = (element: Element) => {
  if (element.tagName === "p" || element.tagName === "li") {
    const content = element.children.filter((child) => !isBlank(child))
    const [only] = content
    if (content.length === 1 && only !== undefined && isTicketLink(only)) {
      only.properties.dataTicketRow = true
      if (element.tagName === "p") element.properties.dataTicketRow = true
    }
  }
  for (const child of element.children)
    if (child.type === "element") mark(child)
}

export const markLoneTicketLinks = () => (tree: Root) => {
  for (const child of tree.children) if (child.type === "element") mark(child)
}
