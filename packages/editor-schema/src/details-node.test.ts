import { buildEditorFromExtensions } from "@lexical/extension"
import {
  $convertFromMarkdownString,
  $convertToMarkdownString
} from "@lexical/mdast"
import { $getRoot, defineExtension } from "lexical"
import { expect, it } from "vitest"

import { $isDetailsNode } from "./details-node"
import { DocNodesExtension } from "./doc-nodes"

const save = (markdown: string) => {
  const editor = buildEditorFromExtensions(
    defineExtension({
      name: "details-test",
      dependencies: [DocNodesExtension],
      onError: (error) => {
        throw error
      }
    })
  )
  let output = ""
  let summaries: Array<string> = []
  editor.update(
    () => {
      $convertFromMarkdownString(markdown)
      summaries = $getRoot()
        .getChildren()
        .filter($isDetailsNode)
        .map((details) => details.getFirstChildOrThrow().getTextContent())
      output = $convertToMarkdownString()
    },
    { discrete: true }
  )
  return { output, summaries }
}

it.each([
  "<details>\n<summary>Full log</summary>\n\n```txt\nEROFS\n```\n\n</details>",
  "<details>\n<summary>a &lt;b&gt; &amp; c</summary>\n\nBody.\n\n</details>",
  "<details>\n\nNo summary.\n\n</details>",
  "<details>\n<summary>Outer</summary>\n\n<details>\n<summary>Inner</summary>\n\nDeep.\n\n</details>\n\n</details>",
  "<callout>\n\n<details>\n<summary>In a callout</summary>\n\nBody.\n\n</details>\n\n</callout>"
])("keeps %j through a save", (markdown) => {
  expect(save(markdown).output).toBe(markdown)
})

it("reads hand-written toggles without blank lines", () => {
  const { output, summaries } = save(
    "<details open><summary>Log</summary>\nLine one.\n</details>\n\nAfter."
  )
  expect(summaries).toEqual(["Log"])
  expect(output).toBe(
    "<details>\n<summary>Log</summary>\n\nLine one.\n\n</details>\n\nAfter."
  )
})

it("leaves an unclosed toggle as text", () => {
  expect(save("<details>\n\nBody.").summaries).toEqual([])
})
