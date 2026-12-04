// @vitest-environment jsdom
import { buildEditorFromExtensions } from "@lexical/extension"
import { RichTextExtension } from "@lexical/rich-text"
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  defineExtension,
  type LexicalEditor
} from "lexical"
import { expect, it, onTestFinished } from "vitest"

import { InlineCodeExitExtension } from "./inline-code-exit-extension"

function editorWithCodeLine() {
  const editor = buildEditorFromExtensions(
    defineExtension({
      name: "test",
      dependencies: [RichTextExtension, InlineCodeExitExtension]
    })
  )
  const root = document.createElement("div")
  root.contentEditable = "true"
  document.body.append(root)
  editor.setRootElement(root)
  onTestFinished(() => {
    editor.setRootElement(null)
    root.remove()
  })
  editor.update(
    () => {
      $getRoot()
        .clear()
        .append(
          $createParagraphNode().append(
            $createTextNode("Run "),
            $createTextNode("bun dev").toggleFormat("code")
          )
        )
        .selectStart()
    },
    { discrete: true }
  )
  return editor
}

function moveCaretToLineEnd(editor: LexicalEditor) {
  editor.update(
    () => {
      const code = $getRoot().getLastDescendant()
      if (!$isTextNode(code)) return
      code.selectEnd().setFormat(code.getFormat())
    },
    { discrete: true }
  )
}

function type(editor: LexicalEditor, text: string) {
  editor.update(
    () => {
      const selection = $getSelection()
      if ($isRangeSelection(selection)) selection.insertText(text)
    },
    { discrete: true }
  )
}

it("types after inline code when the caret moves to its end", () => {
  const editor = editorWithCodeLine()
  moveCaretToLineEnd(editor)
  type(editor, " now")
  editor.read(() => {
    const [, code, after] = $getRoot().getAllTextNodes()
    expect(code?.getTextContent()).toBe("bun dev")
    expect(after?.getTextContent()).toBe(" now")
    expect(after?.hasFormat("code")).toBe(false)
  })
})

it("keeps typing in inline code switched on at its end", () => {
  const editor = editorWithCodeLine()
  moveCaretToLineEnd(editor)
  editor.update(
    () => {
      const selection = $getSelection()
      if ($isRangeSelection(selection)) selection.toggleFormat("code")
    },
    { discrete: true }
  )
  type(editor, "a")
  type(editor, "b")
  editor.read(() => {
    const [, code] = $getRoot().getAllTextNodes()
    expect(code?.getTextContent()).toBe("bun devab")
  })
})
