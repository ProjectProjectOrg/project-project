import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Option from "effect/Option"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import * as Stdio from "effect/Stdio"
import * as Stream from "effect/Stream"

import { usage } from "../CliFailure"
import type { Field } from "./fields"

const decodeJson = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Json)
)

export const readStdin = Effect.gen(function* () {
  const stdio = yield* Stdio.Stdio
  return yield* stdio.stdin.pipe(
    Stream.decodeText(),
    Stream.mkString,
    Effect.mapError(() => usage("Couldn't read standard input."))
  )
})

export const readText = Effect.fnUntraced(function* (source: string) {
  if (source === "-") return yield* readStdin
  const fs = yield* FileSystem.FileSystem
  return yield* fs
    .readFileString(source)
    .pipe(Effect.mapError(() => usage(`Couldn't read ${source}.`)))
})

const textValue = (value: string) =>
  value.startsWith("@") ? readText(value.slice(1)) : Effect.succeed(value)

export type FlagValue = string | number | boolean | ReadonlyArray<string>

export type RawFlags = Readonly<
  Record<string, FlagValue | Option.Option<FlagValue>>
>

export const given = (raw: RawFlags, name: string) => {
  const value = raw[name]
  return Option.isOption(value) ? value : Option.fromNullishOr(value)
}

const isEmptyList = (value: FlagValue) =>
  Array.isArray(value) && value.length === 0

const valueFor = (field: Field, value: FlagValue) => {
  if (field.nullable && field.kind === "string" && value === "null") {
    return Effect.succeed(null)
  }
  if (
    field.kind === "strings" &&
    Array.isArray(value) &&
    value.every((item) => item === "")
  ) {
    return Effect.succeed([])
  }
  if (field.kind === "json" && Predicate.isString(value)) {
    return Effect.flatMap(textValue(value), (text) =>
      decodeJson(text).pipe(
        Effect.mapError(() =>
          usage(`--${field.name} must be JSON (or @file with JSON in it).`)
        )
      )
    )
  }
  if (field.kind === "string" && Predicate.isString(value)) {
    return textValue(value)
  }
  return Effect.succeed(value)
}

export const toolInput = (
  fields: ReadonlyArray<Field>,
  raw: RawFlags,
  scope: Readonly<Record<string, Option.Option<string>>>
) =>
  Effect.gen(function* () {
    const input: Record<string, Schema.Json> = {}
    for (const field of fields) {
      const value = Option.orElse(
        Option.filter(given(raw, field.name), Predicate.not(isEmptyList)),
        () => scope[field.name] ?? Option.none()
      )
      if (Option.isSome(value)) {
        input[field.name] = yield* valueFor(field, value.value)
      }
    }
    return input
  })
