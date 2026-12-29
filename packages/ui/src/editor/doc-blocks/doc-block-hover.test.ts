import { expect, it } from "vitest"

import { handleLeft } from "./doc-block-hover"

it.each([
  { room: "plenty", textLeft: 200, left: 150 },
  { room: "exactly the handle and its gap", textLeft: 150, left: 100 },
  { room: "no gap", textLeft: 147, left: 100 },
  { room: "less than the handle", textLeft: 145, left: null }
])("places the handle with $room beside the text", ({ textLeft, left }) => {
  expect(handleLeft(textLeft, 100)).toBe(left)
})
