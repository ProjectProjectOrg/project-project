// @vitest-environment jsdom
import {
  $createHorizontalRuleNode,
  buildEditorFromExtensions,
  HorizontalRuleExtension
} from "@lexical/extension"
import { RichTextExtension } from "@lexical/rich-text"
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  KEY_ARROW_LEFT_COMMAND,
  defineExtension
} from "lexical"
import { expect, it } from "vitest"

import { CaretSkipExtension } from "./caret-skip-extension"

it("ArrowLeft at a line's start goes past a divider to the end of the line before", () => {
  const editor = buildEditorFromExtensions(
    defineExtension({
      name: "test",
      dependencies: [
        RichTextExtension,
        HorizontalRuleExtension,
        CaretSkipExtension
      ]
    })
  )
  editor.update(
    () => {
      const below = $createParagraphNode().append($createTextNode("Below"))
      $getRoot()
        .clear()
        .append($createParagraphNode().append($createTextNode("Above")))
        .append($createHorizontalRuleNode())
        .append(below)
      below.selectStart()
    },
    { discrete: true }
  )
  editor.update(
    () => {
      editor.dispatchCommand(
        KEY_ARROW_LEFT_COMMAND,
        new KeyboardEvent("keydown", { key: "ArrowLeft" })
      )
    },
    { discrete: true }
  )
  const caret = editor.read(() => {
    const selection = $getSelection()
    return $isRangeSelection(selection)
      ? `${selection.anchor.getNode().getTextContent()}@${selection.anchor.offset}`
      : null
  })
  expect(caret).toBe("Above@5")
})
