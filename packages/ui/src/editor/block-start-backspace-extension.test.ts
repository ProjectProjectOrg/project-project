// @vitest-environment jsdom
import { buildEditorFromExtensions } from "@lexical/extension"
import { $createHeadingNode, RichTextExtension } from "@lexical/rich-text"
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  KEY_BACKSPACE_COMMAND,
  defineExtension
} from "lexical"
import { expect, it } from "vitest"

import { BlockStartBackspaceExtension } from "./block-start-backspace-extension"

it("turns a heading into text when Backspace is pressed at its start", () => {
  const editor = buildEditorFromExtensions(
    defineExtension({
      name: "test",
      dependencies: [RichTextExtension, BlockStartBackspaceExtension]
    })
  )
  editor.update(
    () => {
      const heading = $createHeadingNode("h2").append($createTextNode("Goals"))
      $getRoot()
        .clear()
        .append($createParagraphNode().append($createTextNode("Intro")))
        .append(heading)
      heading.selectStart()
    },
    { discrete: true }
  )
  editor.update(
    () => {
      editor.dispatchCommand(
        KEY_BACKSPACE_COMMAND,
        new KeyboardEvent("keydown", { key: "Backspace" })
      )
    },
    { discrete: true }
  )
  const blocks = editor.read(() =>
    $getRoot()
      .getChildren()
      .map((block) => `${block.getType()}:${block.getTextContent()}`)
  )
  expect(blocks).toEqual(["paragraph:Intro", "paragraph:Goals"])
})
