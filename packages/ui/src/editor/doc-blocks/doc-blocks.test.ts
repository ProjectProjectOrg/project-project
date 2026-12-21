// @vitest-environment jsdom
import { buildEditorFromExtensions } from "@lexical/extension"
import {
  $createListItemNode,
  $createListNode,
  ListExtension
} from "@lexical/list"
import { RichTextExtension } from "@lexical/rich-text"
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  defineExtension
} from "lexical"
import { expect, it } from "vitest"

import { $removeDocBlocks } from "./doc-blocks"

it("removing every item of a list removes the list and returns the next block", () => {
  const editor = buildEditorFromExtensions(
    defineExtension({
      name: "test",
      dependencies: [RichTextExtension, ListExtension]
    })
  )
  let next = ""
  editor.update(
    () => {
      const items = ["Fast", "Delightful"].map((text) =>
        $createListItemNode().append($createTextNode(text))
      )
      $getRoot()
        .clear()
        .append($createParagraphNode().append($createTextNode("Goals")))
        .append($createListNode("bullet").append(...items))
        .append($createParagraphNode().append($createTextNode("After")))
      next = $removeDocBlocks(items)?.getTextContent() ?? ""
    },
    { discrete: true }
  )
  const blocks = editor.read(() =>
    $getRoot()
      .getChildren()
      .map((block) => `${block.getType()}:${block.getTextContent()}`)
  )
  expect(blocks).toEqual(["paragraph:Goals", "paragraph:After"])
  expect(next).toBe("After")
})
