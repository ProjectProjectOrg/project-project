import { buildEditorFromExtensions } from "@lexical/extension"
import { $createLinkNode, LinkExtension } from "@lexical/link"
import {
  $convertFromMarkdownString,
  $convertToMarkdownString
} from "@lexical/mdast"
import { RichTextExtension } from "@lexical/rich-text"
import { $isDetailsNode } from "@pp/editor-schema/details-node"
import { MarkdownExtension } from "@pp/editor-schema/markdown-extension"
import {
  $createTextNode,
  $getRoot,
  $isElementNode,
  defineExtension
} from "lexical"
import { expect, it } from "vitest"

import { DetailsEditingExtension } from "./details-editing-extension"

it("keeps a toggle's summary plain text, as it's saved", () => {
  const editor = buildEditorFromExtensions(
    defineExtension({
      name: "test",
      dependencies: [
        RichTextExtension,
        LinkExtension,
        MarkdownExtension,
        DetailsEditingExtension
      ],
      onError: (error) => {
        throw error
      }
    })
  )
  editor.update(
    () => {
      $convertFromMarkdownString(
        "<details>\n<summary>Logs</summary>\n\nBody\n\n</details>"
      )
      const summary = $getRoot()
        .getChildren()
        .find($isDetailsNode)
        ?.getFirstChild()
      if (!$isElementNode(summary)) throw new Error("no summary")
      summary.append(
        $createTextNode(" from ").toggleFormat("bold"),
        $createLinkNode("https://example.com").append($createTextNode("prod"))
      )
    },
    { discrete: true }
  )
  const summary = editor.read(() =>
    $getRoot().getChildren().find($isDetailsNode)?.getFirstChild()
  )
  expect(
    editor.read(() =>
      $isElementNode(summary)
        ? summary
            .getChildren()
            .map((child) => [
              child.getType(),
              $isElementNode(child) ? 0 : child.getTextContent()
            ])
        : []
    )
  ).toEqual([["text", "Logs from prod"]])
  expect(editor.read($convertToMarkdownString)).toBe(
    "<details>\n<summary>Logs from prod</summary>\n\nBody\n\n</details>"
  )
})
