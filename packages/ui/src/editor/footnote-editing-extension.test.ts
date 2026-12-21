// @vitest-environment jsdom
import { buildEditorFromExtensions } from "@lexical/extension"
import { $convertFromMarkdownString } from "@lexical/mdast"
import { DocNodesExtension } from "@pp/editor-schema/doc-nodes"
import { defineExtension } from "lexical"
import { expect, it } from "vitest"

import { FootnoteEditingExtension } from "./footnote-editing-extension"

it("numbers references by first appearance, and each note by its reference", () => {
  const editor = buildEditorFromExtensions(
    defineExtension({
      name: "test",
      dependencies: [DocNodesExtension, FootnoteEditingExtension]
    })
  )
  const root = document.createElement("div")
  editor.setRootElement(root)
  editor.update(
    () => {
      $convertFromMarkdownString(
        "B[^b], A[^a], B again[^b].\n\n[^a]: Note A.\n\n[^b]: Note B.\n\n[^unused]: Nobody cites this."
      )
    },
    { discrete: true }
  )
  const texts = (selector: string) =>
    [...root.querySelectorAll(selector)].map((element) => element.textContent)
  expect(texts("[data-footnote-ref]")).toEqual(["1", "2", "1"])
  expect(texts("[data-footnote-marker]")).toEqual(["2.", "1.", "unused"])
})
