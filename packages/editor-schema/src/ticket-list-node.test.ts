import { buildEditorFromExtensions } from "@lexical/extension"
import {
  $convertFromMarkdownString,
  $convertToMarkdownString
} from "@lexical/mdast"
import { $dfs } from "@lexical/utils"
import { defineExtension } from "lexical"
import { expect, it } from "vitest"

import { DocNodesExtension } from "./doc-nodes"
import { $isTicketListNode } from "./ticket-list-node"

const read = (markdown: string) => {
  const editor = buildEditorFromExtensions(
    defineExtension({
      name: "ticket-list-test",
      dependencies: [DocNodesExtension],
      onError: (error) => {
        throw error
      }
    })
  )
  let output = ""
  let lists: Array<string> = []
  editor.update(
    () => {
      $convertFromMarkdownString(markdown)
      lists = $dfs()
        .map(({ node }) => node)
        .filter($isTicketListNode)
        .map((node) => node.getUrl())
      output = $convertToMarkdownString()
    },
    { discrete: true }
  )
  return { output, lists }
}

const backlog =
  "https://pp.example/orgs/acme/projects/web/backlog?status=in-progress"

it.each([backlog, `[${backlog}](${backlog})`, `Open work: ${backlog}`])(
  "reads a backlog link as a ticket list and saves it as it was: %s",
  (markdown) => {
    expect(read(markdown)).toEqual({ output: markdown, lists: [backlog] })
  }
)

it("keeps a backlog link with its own words, and other links, as links", () => {
  const markdown = `[Open work](${backlog}) and https://pp.example/orgs/acme/projects/web/tickets/WEB-1`
  expect(read(markdown)).toEqual({ output: markdown, lists: [] })
})
