import { buildEditorFromExtensions } from "@lexical/extension"
import {
  $convertFromMarkdownString,
  $convertToMarkdownString
} from "@lexical/mdast"
import { $getRoot, defineExtension } from "lexical"
import { expect, it } from "vitest"

import { $isCalloutNode } from "./callout-node"
import { DocNodesExtension } from "./doc-nodes"

const read = (markdown: string) => {
  const editor = buildEditorFromExtensions(
    defineExtension({
      name: "callout-test",
      dependencies: [DocNodesExtension],
      onError: (error) => {
        throw error
      }
    })
  )
  let output = ""
  let looks: Array<string> = []
  editor.update(
    () => {
      $convertFromMarkdownString(markdown)
      looks = $getRoot()
        .getChildren()
        .filter($isCalloutNode)
        .map((callout) => `${callout.getIcon()} ${callout.getColor()}`)
      output = $convertToMarkdownString()
    },
    { discrete: true }
  )
  return { output, looks }
}

it.each([
  '<callout icon="Rocket" color="#f16f7e">\n\nLaunch is **Thursday**.\n\n- one\n- two\n\n</callout>',
  "<callout>\n\nNo icon or colour.\n\n</callout>",
  '<callout icon="Siren">\n\n<callout>\n\nNested.\n\n</callout>\n\n</callout>'
])("keeps a callout through a save: %s", (markdown) => {
  const { output, looks } = read(markdown)
  expect(looks).toHaveLength(1)
  expect(output).toBe(markdown)
})

it("reads a hand-written callout without blank lines around its tags", () => {
  const { output, looks } = read(
    'Before\n<callout icon="Rocket">\nInside\n</callout>\nAfter'
  )
  expect(looks).toEqual(["Rocket null"])
  expect(output).toBe(
    'Before\n\n<callout icon="Rocket">\n\nInside\n\n</callout>\n\nAfter'
  )
})

it("drops an icon or colour it doesn't know", () => {
  expect(
    read('<callout icon="Nope" color="red">\n\nHi\n\n</callout>').looks
  ).toEqual(["null null"])
})

it("leaves an unclosed callout tag as text", () => {
  expect(read("<callout>\n\nHi").looks).toEqual([])
})

it("finds callouts inside a ticket block", () => {
  const markdown =
    '<block type="context">\n\n## Context\n\n<callout icon="Rocket">\n\nInside\n\n</callout>\n\n</block>'
  expect(read(markdown).output).toBe(markdown)
})
