// @vitest-environment jsdom
import { buildEditorFromExtensions } from "@lexical/extension"
import { $createHeadingNode, RichTextExtension } from "@lexical/rich-text"
import { $createTextNode, $getRoot, defineExtension } from "lexical"
import { expect, it } from "vitest"

import { HeadingAnchorsExtension } from "./heading-anchors-extension"

it("gives headings GitHub's anchors as their ids", () => {
  const editor = buildEditorFromExtensions(
    defineExtension({
      name: "test",
      dependencies: [RichTextExtension, HeadingAnchorsExtension]
    })
  )
  const root = document.createElement("div")
  editor.setRootElement(root)
  editor.update(
    () => {
      $getRoot()
        .clear()
        .append(
          ...["Check write-back!", "Steps", "Steps", "Ünïcode — done"].map(
            (text) => $createHeadingNode("h2").append($createTextNode(text))
          )
        )
    },
    { discrete: true }
  )
  expect([...root.querySelectorAll("h2")].map((heading) => heading.id)).toEqual(
    ["check-write-back", "steps", "steps-1", "ünïcode--done"]
  )
})
