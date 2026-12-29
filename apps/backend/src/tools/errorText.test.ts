import { it } from "@effect/vitest"
import { InvalidBlocks } from "@pp/shared"
import { Effect, Schema } from "effect"
import * as Data from "effect/Data"
import { describe, expect } from "vitest"

import { toolFailureOf } from "./errorText"

const TestErrors = Data.taggedEnum<Readonly<{ _tag: "NotADomainError" }>>()

const decodeUnknownString = Schema.decodeUnknownEffect(Schema.String)

describe("toolFailureOf", () => {
  it("ends the block issue as a sentence before pointing at list_blocks", () => {
    expect(
      toolFailureOf(
        new InvalidBlocks({
          code: "unclosed",
          line: 2,
          source: '<block type="notes">'
        })
      )?.message
    ).toBe(
      'Invalid block markup: line 2: <block type="notes"> is never closed. ' +
        "Discover valid block types via list_blocks, and see the " +
        "create_ticket/update_ticket descriptions for the format."
    )
  })

  it("leaves untagged values unmapped for the caller to treat as internal", () => {
    expect(toolFailureOf(new Error("boom"))).toBeUndefined()
  })

  it("leaves unknown tags unmapped", () => {
    expect(toolFailureOf(TestErrors.NotADomainError())).toBeUndefined()
  })

  it.effect("preserves schema validation details", () =>
    Effect.gen(function* () {
      const error = yield* decodeUnknownString(42).pipe(Effect.flip)
      const result = toolFailureOf(error)?.message
      expect(result).toContain("Validation error:")
    })
  )
})
