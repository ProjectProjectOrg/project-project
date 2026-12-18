// @vitest-environment jsdom
import { buildEditorFromExtensions } from "@lexical/extension"
import { $isListNode } from "@lexical/list"
import {
  $convertFromMarkdownString,
  $convertToMarkdownString
} from "@lexical/mdast"
import { DocNodesExtension } from "@pp/editor-schema/doc-nodes"
import { TicketId } from "@pp/shared"
import { $getRoot, defineExtension, type LexicalEditor } from "lexical"
import { expect, it } from "vitest"

import { $attachTicket, $ticketSource } from "./make-ticket"

function docEditor(markdown: string) {
  const editor = buildEditorFromExtensions(
    defineExtension({
      name: "make-ticket-test",
      dependencies: [DocNodesExtension],
      $initialEditorState: () => {
        $convertFromMarkdownString(markdown)
      }
    })
  )
  editor.update(() => {}, { discrete: true })
  return editor
}

const markdownOf = (editor: LexicalEditor) =>
  editor.read(() => $convertToMarkdownString())

it("ends a checklist line with its ticket as a plain bullet, and the doc reads back the same", () => {
  const editor = docEditor(
    "- [ ] Pin pages for the team\n- [ ] Show the last editor\n- [ ] Cards show first lines"
  )
  editor.update(
    () => {
      const list = $getRoot().getFirstChild()
      if ($isListNode(list)) list.getChildAtIndex(1)?.selectEnd()
    },
    { discrete: true }
  )
  const source = editor.read($ticketSource)
  expect(source?.title).toBe("Show the last editor")
  if (source === null) return
  editor.update(() => $attachTicket(source.key, TicketId.make("AV-9")), {
    discrete: true
  })

  const markdown = markdownOf(editor)
  expect(markdown).toContain("- [ ] Pin pages for the team")
  expect(markdown).toContain("Show the last editor [AV-9](mention:ticket/AV-9)")
  expect(markdown).not.toContain("[ ] Show the last editor")
  expect(markdown).toContain("- [ ] Cards show first lines")
  expect(markdownOf(docEditor(markdown))).toBe(markdown)
})
