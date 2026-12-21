import { buildEditorFromExtensions } from "@lexical/extension"
import {
  $convertFromMarkdownString,
  $convertToMarkdownString
} from "@lexical/mdast"
import { defineExtension } from "lexical"
import { expect, it } from "vitest"

import { DocNodesExtension } from "./doc-nodes"

const save = (markdown: string) => {
  const editor = buildEditorFromExtensions(
    defineExtension({
      name: "footnote-test",
      dependencies: [DocNodesExtension],
      onError: (error) => {
        throw error
      }
    })
  )
  let output = ""
  editor.update(
    () => {
      $convertFromMarkdownString(markdown)
      output = $convertToMarkdownString()
    },
    { discrete: true }
  )
  return output
}

it.each([
  "Docs are files[^1], read by agents[^Agents].\n\n[^1]: Markdown on disk.\n\n[^Agents]: Over **MCP**.",
  "A note[^long].\n\n[^long]: First paragraph.\n\n    Second paragraph.\n\n    - and a list"
])("keeps footnotes through a save: %j", (markdown) => {
  expect(save(markdown)).toBe(markdown)
})
