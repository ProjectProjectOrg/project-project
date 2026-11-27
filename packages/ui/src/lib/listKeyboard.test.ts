import { expect, it } from "vitest"

import { stepItem } from "./listKeyboard"

const sections = [["T-1", "T-2"], [], ["T-3"]]

it("steps across sections, skipping empty ones", () => {
  expect(stepItem(sections, "T-2", 1)).toBe("T-3")
  expect(stepItem(sections, "T-3", -1)).toBe("T-2")
})

it("stays on the first or last ticket at the ends", () => {
  expect(stepItem(sections, "T-1", -1)).toBe("T-1")
  expect(stepItem(sections, "T-3", 1)).toBe("T-3")
})

it("starts from the first ticket when the current one is not shown", () => {
  expect(stepItem(sections, null, -1)).toBe("T-1")
  expect(stepItem(sections, "T-9", 1)).toBe("T-1")
  expect(stepItem([], null, 1)).toBeNull()
})
