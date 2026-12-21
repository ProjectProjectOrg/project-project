import { expect, it } from "vitest"

import { markdownHeadings } from "./heading-anchors"

it("lists a doc's headings with the anchors its editor gives them", () => {
  expect(
    markdownHeadings(
      "# Plan\n\n```\n# not a heading\n```\n\n## `DocRooms` steps\n\n> ## Quoted\n\n## `DocRooms` steps"
    )
  ).toEqual([
    { depth: 1, text: "Plan", anchor: "plan" },
    { depth: 2, text: "DocRooms steps", anchor: "docrooms-steps" },
    { depth: 2, text: "DocRooms steps", anchor: "docrooms-steps-1" }
  ])
})
