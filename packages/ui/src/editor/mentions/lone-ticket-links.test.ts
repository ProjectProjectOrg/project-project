import type { Element, Root } from "hast"
import { expect, it } from "vitest"

import { markLoneTicketLinks } from "./lone-ticket-links"

const link = (href: string) => {
  const element: Element = {
    type: "element",
    tagName: "a",
    properties: { href },
    children: [{ type: "text", value: href }]
  }
  return element
}

const block = (tagName: string, children: Element["children"]) => {
  const element: Element = {
    type: "element",
    tagName,
    properties: {},
    children
  }
  return element
}

it("marks a ticket alone on its line, not one inside a sentence or other links", () => {
  const alone = link("mention:ticket/AV-12")
  const inSentence = link("mention:ticket/AV-9")
  const inBullet = link("mention:ticket/AV-4")
  const person = link("mention:user/mira")
  const paragraph = block("p", [{ type: "text", value: " " }, alone])
  const sentence = block("p", [
    { type: "text", value: "Blocked by " },
    inSentence
  ])
  const list = block("ul", [block("li", [inBullet]), block("li", [person])])
  const tree: Root = { type: "root", children: [paragraph, sentence, list] }

  markLoneTicketLinks()(tree)

  expect(alone.properties.dataTicketRow).toBe(true)
  expect(paragraph.properties.dataTicketRow).toBe(true)
  expect(inBullet.properties.dataTicketRow).toBe(true)
  expect(inSentence.properties.dataTicketRow).toBeUndefined()
  expect(sentence.properties.dataTicketRow).toBeUndefined()
  expect(person.properties.dataTicketRow).toBeUndefined()
})
