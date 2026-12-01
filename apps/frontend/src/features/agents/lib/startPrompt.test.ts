import type { AgentStart } from "@pp/shared"
import * as DateTime from "effect/DateTime"
import { describe, expect, it } from "vitest"

import { withInstructions, withStart } from "./startPrompt"

describe("withInstructions", () => {
  it("puts the note where the template asks for instructions", () => {
    expect(
      withInstructions(
        "Work on it.\n\n{{ instructions }}\n\n$ship",
        "Keep $& small"
      )
    ).toBe("Work on it.\n\nKeep $& small\n\n$ship")
  })

  it("adds the note after a template without instructions", () => {
    expect(withInstructions("Work on it.", "Keep it small")).toBe(
      "Work on it.\n\nKeep it small"
    )
  })
})

const start = (threadId: string, location: string) =>
  ({
    provider: "t3code",
    threadId,
    link: null,
    location,
    modelSelection: null,
    startedAt: DateTime.makeUnsafe(0)
  }) satisfies AgentStart

describe("withStart", () => {
  it("puts a new start first and replaces a repeat of the same thread", () => {
    expect(
      withStart([start("a", "web"), start("b", "web")], start("b", "api"))
    ).toEqual([start("b", "api"), start("a", "web")])
  })
})
