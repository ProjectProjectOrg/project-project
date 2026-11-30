// @vitest-environment jsdom
import { $getRoot, $getSelection, createEditor } from "lexical"
import { expect, it } from "vitest"

import { $loadForStart } from "./PromptEditor"
import { PromptFieldNode } from "./PromptFieldNode"
import { SkillNode } from "./SkillNode"

// What typing gives once the template is loaded for a start.
const typedAfterLoading = (template: string) => {
  const editor = createEditor({
    nodes: [PromptFieldNode, SkillNode],
    onError: (error) => {
      throw error
    }
  })
  let text = ""
  editor.update(
    () => {
      $loadForStart(template)
      $getSelection()?.insertText("NOTE")
      text = $getRoot().getTextContent()
    },
    { discrete: true }
  )
  return text
}

it("puts the caret where {{instructions}} was, or at the end", () => {
  expect(typedAfterLoading("Work on {{ticket.id}}.\n\n{{instructions}}")).toBe(
    "Work on {{ticket.id}}.\n\nNOTE"
  )
  expect(typedAfterLoading("Fix it: {{ instructions }} now\nThanks")).toBe(
    "Fix it: NOTE now\nThanks"
  )
  // A chip ending a line keeps a space after it, trimmed when read out.
  expect(typedAfterLoading("{{instructions}}{{branch}}")).toBe(
    "NOTE{{branch}} "
  )
  expect(typedAfterLoading("On {{branch}}")).toBe("On {{branch}} NOTE")
})
