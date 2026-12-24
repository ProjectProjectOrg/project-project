import * as Result from "effect/Result"
import * as Schema from "effect/Schema"

import type { Decode } from "./bridge"

const ToolResult = Schema.Struct({
  isError: Schema.optional(Schema.Boolean),
  structuredContent: Schema.optional(Schema.Unknown),
  content: Schema.optional(
    Schema.Array(
      Schema.Struct({
        type: Schema.String,
        text: Schema.optional(Schema.String)
      })
    )
  )
})

export type ToolResult = typeof ToolResult.Type

export const decodeToolResult = Schema.decodeUnknownOption(ToolResult)

const textOf = (result: ToolResult) =>
  (result.content ?? [])
    .flatMap((part) => (part.text === undefined ? [] : [part.text]))
    .join("\n")

export const toolOutcome = <A>(result: ToolResult, decode: Decode<A>) =>
  result.isError === true
    ? Result.fail(textOf(result))
    : Result.fromOption(decode(result.structuredContent), () => "")

const TASK = /^\s*[-*+] \[([ xX])\]/gmu

export const taskProgress = (markdown: string) => {
  const marks = Array.from(markdown.matchAll(TASK), (match) => match[1])
  return {
    done: marks.filter((mark) => mark !== " ").length,
    total: marks.length
  }
}
