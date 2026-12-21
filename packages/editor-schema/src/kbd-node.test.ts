import { buildEditorFromExtensions } from "@lexical/extension"
import {
  $convertFromMarkdownString,
  $convertToMarkdownString
} from "@lexical/mdast"
import { $getRoot, $isElementNode, defineExtension } from "lexical"
import { expect, it } from "vitest"

import { DocNodesExtension } from "./doc-nodes"
import { $isKbdNode } from "./kbd-node"

const save = (markdown: string) => {
  const editor = buildEditorFromExtensions(
    defineExtension({
      name: "kbd-test",
      dependencies: [DocNodesExtension],
      onError: (error) => {
        throw error
      }
    })
  )
  let output = ""
  let keys: Array<string> = []
  editor.update(
    () => {
      $convertFromMarkdownString(markdown)
      const paragraph = $getRoot().getFirstChild()
      keys = $isElementNode(paragraph)
        ? paragraph
            .getChildren()
            .filter($isKbdNode)
            .map((key) => key.getTextContent())
        : []
      output = $convertToMarkdownString()
    },
    { discrete: true }
  )
  return { output, keys }
}

it("reads keys and saves them as GitHub's kbd", () => {
  const markdown = "Press <kbd>Ctrl</kbd> + <kbd>**R**</kbd> to reload."
  expect(save(markdown)).toEqual({
    output: markdown,
    keys: ["Ctrl", "R"]
  })
})

it("leaves an unpaired tag as text", () => {
  expect(save("Press <kbd>Ctrl to reload.")).toEqual({
    output: "Press \\<kbd>Ctrl to reload.",
    keys: []
  })
})
